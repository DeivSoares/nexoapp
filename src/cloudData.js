import { collection, deleteDoc, doc, getDoc, getDocs, getFirestore, onSnapshot, query, runTransaction, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { firebaseApp } from "./firebase.js";
import { createCompanyMembership, getCompanyBusinessAccess, resolveTeamCompanyId } from "./membership.js";
import { billingSnapshot, reconcileApprovedBilling } from "./billingReview.js";

const MEMBERSHIPS_COLLECTION = "companyMemberships";
const PLATFORM_ADMINS_COLLECTION = "platformAdmins";
const COMPANIES_COLLECTION = "companies";
const LEGACY_COLLECTION = "nexoUsers";

function getInitials(name) {
  return name.trim().split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
}

function getDatabase() {
  if (!firebaseApp) throw new Error("O Firebase não está configurado. Confira as variáveis do projeto.");
  return getFirestore(firebaseApp);
}

function getCompanyId(membership) {
  const companyId = membership?.companyId;
  if (typeof companyId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(companyId)) {
    throw new Error("Esta conta ainda não está vinculada a uma empresa. Peça ao administrador para criar o vínculo em companyMemberships no Firestore.");
  }
  return companyId;
}

function getCompanyDocument(database, companyId) {
  return doc(database, COMPANIES_COLLECTION, companyId, "data", "main");
}

function getLedgerDocument(database, companyId) {
  return doc(database, COMPANIES_COLLECTION, companyId, "finance", "main");
}

function billingSourceRef(database, companyId) {
  return doc(database, COMPANIES_COLLECTION, companyId, "discordBilling", "source");
}

function saveBillingSource(transaction, database, companyId, shared) {
  transaction.set(billingSourceRef(database, companyId), {
    revision: shared.billingRevision,
    clients: billingSnapshot(shared.clients),
  });
}

function normalizeForComparison(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(normalizeForComparison);
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalizeForComparison(value[key])]));
}

function sharedData(next, prior = null) {
  const clients = next.clients;
  const changed = prior && JSON.stringify(normalizeForComparison(clients))
    !== JSON.stringify(normalizeForComparison(prior.clients));
  return {
    schemaVersion: 2,
    billingRevision: (prior?.billingRevision ?? 0) + (changed ? 1 : 0),
    clients,
    services: next.services,
    team: next.team,
    activity: next.activity,
  };
}

function sharedView(data, validateData) {
  if (data.schemaVersion !== 2) throw new Error("Peça ao administrador para concluir a migração financeira.");
  return validateData({ ...data, transactions: [] });
}

function withLedger(shared, ledger) {
  return {
    ...shared,
    transactions: ledger ? reconcileApprovedBilling(ledger, shared.clients).transactions : [],
    financePlan: ledger?.financePlan,
    financeActivity: ledger?.activity || [],
    approvedRevision: ledger?.approvedRevision ?? null,
    approvedClients: ledger?.approvedClients || [],
  };
}

function getCompanyServicesCollection(database, companyId) {
  return collection(database, COMPANIES_COLLECTION, companyId, "services");
}

function getCompanyTeamCollection(database, companyId) {
  return collection(database, COMPANIES_COLLECTION, companyId, "team");
}

function getTeamDirectoryMember(member, uid, canManageUsers) {
  const name = typeof member.name === "string" && member.name.trim() ? member.name.trim() : "Usuário";
  const roles = ["Administrador", "Financeiro", "Operações", "Leitura", "Membro"];
  const role = canManageUsers
    ? "Administrador"
    : roles.includes(member.role) && member.role !== "Administrador" ? member.role : "Membro";
  const normalizedUsername = typeof member.username === "string"
    ? member.username.trim().toLocaleLowerCase("en-US")
    : "";
  const username = /^[a-z0-9][a-z0-9._-]{2,63}$/.test(normalizedUsername) ? normalizedUsername : "";
  return {
    id: typeof member.id === "string" && member.id ? member.id : `user-${uid}`,
    name,
    username,
    email: typeof member.email === "string" ? member.email : "",
    role,
    initials: getInitials(name),
    tone: typeof member.tone === "string" ? member.tone : "avatar-blue",
    status: typeof member.status === "string" ? member.status : "Ativo",
    authUid: uid,
  };
}

export async function loadPlatformAdminAccess(uid) {
  if (!uid) return false;
  const snapshot = await getDoc(doc(getDatabase(), PLATFORM_ADMINS_COLLECTION, uid));
  return snapshot.exists() && snapshot.data().active === true;
}

async function syncLegacyTeamDirectory(uid, validateData) {
  const database = getDatabase();
  const membershipDocument = doc(database, MEMBERSHIPS_COLLECTION, uid);
  const membershipSnapshot = await getDoc(membershipDocument);
  if (!membershipSnapshot.exists()) return;
  const initialMembership = membershipSnapshot.data();
  if (initialMembership.active !== true || initialMembership.canManageUsers !== true) return;

  const companyId = getCompanyId(initialMembership);
  const companyDocument = getCompanyDocument(database, companyId);
  const teamCollection = getCompanyTeamCollection(database, companyId);
  const [companySnapshot, teamSnapshot] = await Promise.all([
    getDoc(companyDocument),
    getDocs(query(teamCollection)),
  ]);
  if (!companySnapshot.exists()) return;
  const indexedUids = new Set(teamSnapshot.docs.map((snapshot) => snapshot.id));
  const initialMembers = sharedView(companySnapshot.data(), validateData).team.filter((member) =>
    typeof member.authUid === "string" && member.authUid && !indexedUids.has(member.authUid));
  if (!initialMembers.length) return;

  await runTransaction(database, async (transaction) => {
    const managerSnapshot = await transaction.get(membershipDocument);
    if (!managerSnapshot.exists()) return;
    const managerMembership = managerSnapshot.data();
    if (managerMembership.active !== true || managerMembership.canManageUsers !== true
      || getCompanyId(managerMembership) !== companyId) return;
    const companySnapshot = await transaction.get(companyDocument);
    if (!companySnapshot.exists()) return;
    const currentMembers = sharedView(companySnapshot.data(), validateData).team.filter((member) =>
      typeof member.authUid === "string" && member.authUid && !indexedUids.has(member.authUid));
    const legacyMembers = currentMembers.filter((member) =>
      initialMembers.some((initialMember) => initialMember.authUid === member.authUid));
    if (!legacyMembers.length) return;

    const memberDocuments = legacyMembers.map((member) => doc(teamCollection, member.authUid));
    const existingTeamDocuments = await Promise.all(memberDocuments.map((memberDocument) =>
      transaction.get(memberDocument)));
    const memberMemberships = await Promise.all(legacyMembers.map((member) =>
      transaction.get(doc(database, MEMBERSHIPS_COLLECTION, member.authUid))));
    legacyMembers.forEach((member, index) => {
      if (existingTeamDocuments[index].exists()) return;
      const memberMembership = memberMemberships[index];
      if (!memberMembership.exists()) return;
      const memberData = memberMembership.data();
      if (memberData.companyId !== companyId || memberData.active !== true) return;
      transaction.set(
        memberDocuments[index],
        getTeamDirectoryMember(member, member.authUid, memberData.canManageUsers === true),
      );
    });
  });
}

export async function loadCloudData(uid, loadFallback, afterMigration, validateData) {
  if (!uid) throw new Error("Não há uma sessão autenticada para carregar os dados.");
  const database = getDatabase();
  const membershipDocument = doc(database, MEMBERSHIPS_COLLECTION, uid);
  const legacyDocument = doc(database, LEGACY_COLLECTION, uid);
  let createdCompanyData = false;

  const data = await runTransaction(database, async (transaction) => {
    createdCompanyData = false;
    const membershipSnapshot = await transaction.get(membershipDocument);
    if (!membershipSnapshot.exists()) {
      throw new Error("Esta conta ainda não está vinculada a uma empresa. Peça ao administrador para criar o vínculo em companyMemberships no Firestore.");
    }

    const membership = membershipSnapshot.data();
    if (membership.active !== true) throw new Error("Seu vínculo com a empresa está inativo.");
    const companyId = getCompanyId(membership);
    const companyDocument = getCompanyDocument(database, companyId);
    const companySnapshot = await transaction.get(companyDocument);
    if (companySnapshot.exists() && companySnapshot.data().schemaVersion === 2) {
      const current = sharedView(companySnapshot.data(), validateData);
      if (membership.canManageUsers === true && companyId === "dvsweb") {
        const source = await transaction.get(billingSourceRef(database, companyId));
        if (source.data()?.revision !== current.billingRevision) saveBillingSource(transaction, database, companyId, current);
      }
      return current;
    }
    if (membership.canManageUsers !== true) {
      throw new Error("Peça a um administrador da empresa para inicializar ou migrar os dados do Ascend.");
    }

    const ledgerDocument = getLedgerDocument(database, companyId);
    const ledgerSnapshot = await transaction.get(ledgerDocument);
    if (ledgerSnapshot.exists()) throw new Error("Migração interrompida: já existe um financeiro para a empresa.");
    const legacySnapshot = companySnapshot.exists() ? companySnapshot : await transaction.get(legacyDocument);
    const legacy = legacySnapshot.exists() ? validateData(legacySnapshot.data()) : loadFallback();
    const services = legacy.services.map((service) => ({
      ...service,
      id: typeof service.id === "string" && service.id
        ? service.id : `service-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
    }));
    const refs = [...new Map(services.map((service) => [service.id, service])).values()].map((service) => ({
      service,
      ref: doc(getCompanyServicesCollection(database, companyId), service.id),
    }));
    const existing = await Promise.all(refs.map(({ ref }) => transaction.get(ref)));
    const shared = sharedData({ ...legacy, activity: [], services: [] });
    if (companySnapshot.exists()) {
      transaction.set(doc(database, COMPANIES_COLLECTION, companyId, "finance", "legacyBackup"), companySnapshot.data());
    } else {
      createdCompanyData = true;
    }
    transaction.set(companyDocument, shared);
    if (companyId === "dvsweb") saveBillingSource(transaction, database, companyId, shared);
    transaction.set(ledgerDocument, {
      transactions: legacy.transactions,
      financePlan: legacy.financePlan || {},
      activity: legacy.activity,
      approvedRevision: 0,
      approvedClients: billingSnapshot(legacy.clients),
    });
    refs.forEach(({ service, ref }, index) => {
      if (!existing[index].exists()) transaction.set(ref, service);
    });
    return sharedView(shared, validateData);
  });

  if (createdCompanyData) afterMigration(uid);
  await syncLegacyTeamDirectory(uid, validateData);
  return data;
}

export async function loadCloudPlatformTeamMembers(uid) {
  if (!uid) throw new Error("Não há uma sessão autenticada para listar usuários.");
  const database = getDatabase();
  const platformAdminSnapshot = await getDoc(doc(database, PLATFORM_ADMINS_COLLECTION, uid));
  if (!platformAdminSnapshot.exists() || platformAdminSnapshot.data().active !== true) {
    throw new Error("Esta conta não tem acesso à lista global de usuários.");
  }

  const membershipsSnapshot = await getDocs(collection(database, MEMBERSHIPS_COLLECTION));
  const companyIds = [...new Set(membershipsSnapshot.docs
    .map((snapshot) => snapshot.data().companyId)
    .filter((companyId) => typeof companyId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(companyId)))];
  const teamSnapshots = await Promise.all(companyIds.map((companyId) =>
    getDocs(query(getCompanyTeamCollection(database, companyId)))));
  const directoryByPath = new Map(teamSnapshots.flatMap((snapshot) =>
    snapshot.docs.map((memberSnapshot) => [memberSnapshot.ref.path, memberSnapshot.data()])));

  return membershipsSnapshot.docs
    .map((snapshot) => {
      const membership = snapshot.data();
      const companyId = membership.companyId;
      if (typeof companyId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(companyId)) return null;
      const directoryPath = `${COMPANIES_COLLECTION}/${companyId}/team/${snapshot.id}`;
      const directoryMember = directoryByPath.get(directoryPath) || {};
      const member = getTeamDirectoryMember({
        ...directoryMember,
        name: directoryMember.name || membership.usuario,
        status: membership.active === true ? directoryMember.status : "Inativo",
      }, snapshot.id, membership.canManageUsers === true);
      return { ...member, companyId, profileIndexed: Boolean(directoryByPath.has(directoryPath)) };
    })
    .filter(Boolean)
    .sort((left, right) => left.companyId.localeCompare(right.companyId) || left.name.localeCompare(right.name));
}

export async function updateCloudPlatformTeamMember(adminUid, companyId, memberUid, changes) {
  if (!adminUid || !companyId || !memberUid) throw new Error("Selecione uma conta válida para editar.");
  if (typeof changes.name !== "string" || !changes.name.trim()) throw new Error("Informe o nome do usuário.");
  if (!["Administrador", "Financeiro", "Operações", "Leitura", "Membro"].includes(changes.role)) {
    throw new Error("Selecione uma função válida.");
  }

  const database = getDatabase();
  const adminDocument = doc(database, PLATFORM_ADMINS_COLLECTION, adminUid);
  const memberMembershipDocument = doc(database, MEMBERSHIPS_COLLECTION, memberUid);
  const memberDocument = doc(getCompanyTeamCollection(database, companyId), memberUid);

  return runTransaction(database, async (transaction) => {
    const adminSnapshot = await transaction.get(adminDocument);
    const membershipSnapshot = await transaction.get(memberMembershipDocument);
    const memberSnapshot = await transaction.get(memberDocument);
    if (!adminSnapshot.exists() || adminSnapshot.data().active !== true) {
      throw new Error("Esta conta não tem permissão para gerenciar usuários globalmente.");
    }
    if (!membershipSnapshot.exists()) throw new Error("O vínculo Firebase deste usuário não foi encontrado.");
    const membership = membershipSnapshot.data();
    if (membership.companyId !== companyId) throw new Error("A empresa deste usuário mudou. Atualize a lista e tente novamente.");
    if (membership.active !== true) throw new Error("Não é possível editar um usuário inativo.");
    if (!memberSnapshot.exists()) {
      throw new Error("O perfil deste usuário ainda não foi indexado. Peça a um administrador da empresa para entrar no app e sincronizar a equipe.");
    }

    const currentMember = { ...memberSnapshot.data(), authUid: memberUid };
    const updatedMember = {
      ...getTeamDirectoryMember(currentMember, memberUid, membership.canManageUsers === true),
      name: changes.name.trim(),
      role: changes.role,
      initials: getInitials(changes.name.trim()),
    };
    const membershipChanges = {
      usuario: updatedMember.name,
      canManageUsers: updatedMember.role === "Administrador",
    };

    transaction.update(memberDocument, {
      name: updatedMember.name,
      initials: updatedMember.initials,
      role: updatedMember.role,
    });
    transaction.update(memberMembershipDocument, membershipChanges);

    return {
      member: { ...updatedMember, companyId },
      membership: { ...membership, ...membershipChanges },
    };
  });
}

export async function createCloudService(uid, service) {
  if (!uid) throw new Error("Não há uma sessão autenticada para cadastrar o serviço.");
  const database = getDatabase();
  const membershipSnapshot = await getDoc(doc(database, MEMBERSHIPS_COLLECTION, uid));
  if (!membershipSnapshot.exists()) throw new Error("Esta conta não está vinculada a uma empresa.");
  const servicesCollection = getCompanyServicesCollection(database, getCompanyId(membershipSnapshot.data()));
  await setDoc(doc(servicesCollection, service.id), service);
}

export async function updateCloudService(uid, serviceId, changes, updateClients, validateData) {
  if (!uid) throw new Error("Não há uma sessão autenticada para atualizar o serviço.");
  const database = getDatabase();
  const membershipDocument = doc(database, MEMBERSHIPS_COLLECTION, uid);
  await runTransaction(database, async (transaction) => {
    const membershipSnapshot = await transaction.get(membershipDocument);
    if (!membershipSnapshot.exists()) throw new Error("Esta conta não está vinculada a uma empresa.");
    const companyId = getCompanyId(membershipSnapshot.data());
    const serviceDocument = doc(getCompanyServicesCollection(database, companyId), serviceId);
    const companyDocument = getCompanyDocument(database, companyId);
    const serviceSnapshot = await transaction.get(serviceDocument);
    const companySnapshot = await transaction.get(companyDocument);
    if (!serviceSnapshot.exists()) throw new Error("O serviço não foi encontrado no Firestore.");
    if (!companySnapshot.exists()) throw new Error("Os dados compartilhados da empresa não foram encontrados.");

    const currentData = sharedView(companySnapshot.data(), validateData);
    const currentService = { ...serviceSnapshot.data(), id: serviceSnapshot.id };
    const nextData = updateClients(currentData, currentService, changes);
    transaction.update(serviceDocument, changes);
    if (nextData !== currentData) {
      const nextShared = sharedData(nextData, currentData);
      transaction.set(companyDocument, nextShared);
      if (companyId === "dvsweb" && nextShared.billingRevision !== currentData.billingRevision) {
        saveBillingSource(transaction, database, companyId, nextShared);
      }
    }
  });
}

export async function deleteCloudService(uid, serviceId) {
  if (!uid) throw new Error("Não há uma sessão autenticada para excluir o serviço.");
  const database = getDatabase();
  const membershipSnapshot = await getDoc(doc(database, MEMBERSHIPS_COLLECTION, uid));
  if (!membershipSnapshot.exists()) throw new Error("Esta conta não está vinculada a uma empresa.");
  await deleteDoc(doc(getCompanyServicesCollection(database, getCompanyId(membershipSnapshot.data())), serviceId));
}

export async function updateCloudData(uid, update, validateData, mode = "operations") {
  if (!uid) throw new Error("Não há uma sessão autenticada para salvar os dados.");
  const database = getDatabase();
  const membershipDocument = doc(database, MEMBERSHIPS_COLLECTION, uid);

  return runTransaction(database, async (transaction) => {
    const membershipSnapshot = await transaction.get(membershipDocument);
    if (!membershipSnapshot.exists()) {
      throw new Error("Esta conta não está vinculada a uma empresa. Peça ao administrador para configurar companyMemberships no Firestore.");
    }
    const companyId = getCompanyId(membershipSnapshot.data());
    const companyDocument = getCompanyDocument(database, companyId);
    const companySnapshot = await transaction.get(companyDocument);
    if (!companySnapshot.exists()) throw new Error("Os dados da empresa ainda não foram inicializados no Firestore.");

    const shared = sharedView(companySnapshot.data(), validateData);
    if (mode === "finance") {
      const ledgerDocument = getLedgerDocument(database, companyId);
      const ledgerSnapshot = await transaction.get(ledgerDocument);
      if (!ledgerSnapshot.exists()) throw new Error("O financeiro ainda não foi inicializado.");
      const ledger = ledgerSnapshot.data();
      const current = { ...withLedger(shared, ledger), activity: ledger.activity };
      const next = update(current);
      if (next === current) return { changed: false };
      let nextRevision = shared.billingRevision;
      if (next.clients !== current.clients) {
        if (membershipSnapshot.data().canManageUsers !== true) {
          throw new Error("Somente administradores podem remover cobranças vinculadas a contratos.");
        }
        const nextShared = sharedData({ ...shared, clients: next.clients }, shared);
        nextRevision = nextShared.billingRevision;
        transaction.set(companyDocument, nextShared);
        if (companyId === "dvsweb" && nextShared.billingRevision !== shared.billingRevision) {
          saveBillingSource(transaction, database, companyId, nextShared);
        }
      }
      transaction.update(ledgerDocument, {
        transactions: next.transactions,
        financePlan: next.financePlan || {},
        activity: next.activity,
        ...(nextRevision > ledger.approvedRevision ? {
          approvedClients: billingSnapshot(next.clients),
          approvedRevision: nextRevision,
          approvedBy: uid, approvedAt: serverTimestamp(),
        } : {}),
      });
      return { changed: true };
    }
    const next = update(shared);
    if (next === shared) return { changed: false };
    const nextShared = sharedData(next, shared);
    transaction.set(companyDocument, nextShared);
    if (companyId === "dvsweb" && nextShared.billingRevision !== shared.billingRevision) {
      saveBillingSource(transaction, database, companyId, nextShared);
    }
    return { changed: true };
  });
}

export async function approveCloudBilling(uid, revision, validateData) {
  if (!uid || !Number.isSafeInteger(revision) || revision < 0) throw new Error("Revisão inválida.");
  const database = getDatabase();
  return runTransaction(database, async (transaction) => {
    const membership = await transaction.get(doc(database, MEMBERSHIPS_COLLECTION, uid));
    if (!membership.exists() || membership.data().active !== true) throw new Error("Vínculo inativo.");
    const companyId = getCompanyId(membership.data());
    const company = await transaction.get(getCompanyDocument(database, companyId));
    const ledgerRef = getLedgerDocument(database, companyId);
    const ledger = await transaction.get(ledgerRef);
    if (!company.exists() || !ledger.exists()) throw new Error("O financeiro ainda não foi inicializado.");
    const current = sharedView(company.data(), validateData);
    const previous = ledger.data();
    if (current.billingRevision !== revision) throw new Error("Os dados mudaram. Confira a nova revisão antes de aprovar.");
    if (revision <= previous.approvedRevision) return false;
    const approved = reconcileApprovedBilling(previous, current.clients);
    transaction.update(ledgerRef, {
      transactions: approved.transactions,
      approvedClients: approved.approvedClients,
      approvedRevision: revision,
      approvedBy: uid,
      approvedAt: serverTimestamp(),
    });
    return true;
  });
}

export async function createCloudTeamMember(currentUid, username, password, member, update, validateData, requestedCompanyId) {
  if (!currentUid) throw new Error("Não há uma sessão autenticada para gerenciar a equipe.");
  const database = getDatabase();
  const managerMembership = doc(database, MEMBERSHIPS_COLLECTION, currentUid);
  const managerSnapshot = await getDoc(managerMembership);
  if (!managerSnapshot.exists()) throw new Error("Seu usuário não possui uma associação de empresa.");
  const managerData = managerSnapshot.data();
  if (managerData.active !== true) {
    throw new Error("Sua conta está inativa na empresa.");
  }

  const managerCompanyId = getCompanyId(managerData);
  const platformAdminDocument = doc(database, PLATFORM_ADMINS_COLLECTION, currentUid);
  const platformAdminSnapshot = await getDoc(platformAdminDocument);
  const isPlatformAdmin = platformAdminSnapshot.exists() && platformAdminSnapshot.data().active === true;
  const companyId = resolveTeamCompanyId(managerCompanyId, requestedCompanyId, isPlatformAdmin);

  if (!isPlatformAdmin && managerData.canManageUsers !== true) {
    throw new Error("Sua conta não tem permissão para criar usuários. Peça ao administrador para habilitar canManageUsers no vínculo do seu UID.");
  }

  const { createProvisioningAccount } = await import("./teamAuth.js");
  const account = await createProvisioningAccount(username, password);

  try {
    const newUid = account.uid;
    const newMembership = doc(database, MEMBERSHIPS_COLLECTION, newUid);
    const { data } = await runTransaction(database, async (transaction) => {
      const managerSnapshot = await transaction.get(managerMembership);
      const platformAdminSnapshot = await transaction.get(platformAdminDocument);
      if (!managerSnapshot.exists()) throw new Error("Seu usuário não possui uma associação de empresa.");
      const managerData = managerSnapshot.data();
      const transactionIsPlatformAdmin = platformAdminSnapshot.exists() && platformAdminSnapshot.data().active === true;
      if (managerData.active !== true) throw new Error("Sua conta está inativa na empresa.");
      if (getCompanyId(managerData) !== managerCompanyId) throw new Error("A empresa vinculada à sua conta foi alterada durante o cadastro.");
      if (!transactionIsPlatformAdmin && managerData.canManageUsers !== true) {
        throw new Error("Sua conta não tem permissão para criar usuários. Peça ao administrador para habilitar canManageUsers no vínculo do seu UID.");
      }
      if (resolveTeamCompanyId(managerCompanyId, companyId, transactionIsPlatformAdmin) !== companyId) {
        throw new Error("Sua permissão para criar usuários nesta empresa foi alterada.");
      }

      const newMembershipData = createCompanyMembership(companyId, member.role, member.name);
      if (transactionIsPlatformAdmin) {
        transaction.set(newMembership, newMembershipData);
        transaction.set(doc(getCompanyTeamCollection(database, companyId), newUid), { ...member, authUid: newUid });
        return { data: null };
      }

      const companyDocument = getCompanyDocument(database, companyId);
      const companySnapshot = await transaction.get(companyDocument);
      if (!companySnapshot.exists()) throw new Error("Os dados compartilhados da empresa não foram inicializados.");

      const current = sharedView(companySnapshot.data(), validateData);
      const next = update(current, { ...member, authUid: newUid });
      transaction.set(newMembership, newMembershipData);
      transaction.set(companyDocument, sharedData(next, current));
      transaction.set(
        doc(getCompanyTeamCollection(database, companyId), newUid),
        { ...member, authUid: newUid },
      );
      return { data: next };
    });
    return { data, uid: newUid, username: username.trim().toLocaleLowerCase("en-US"), companyId };
  } catch (error) {
    try {
      await account.cleanup();
    } catch (cleanupError) {
      console.error("Não foi possível remover a conta Firebase criada sem vínculo de empresa.", cleanupError);
      throw new Error(`A conta Firebase foi criada, mas não foi vinculada à empresa e não pôde ser removida automaticamente. Erro do vínculo: ${error.message} Remova a conta órfã em Authentication > Users antes de tentar novamente.`, { cause: error });
    }
    throw error;
  } finally {
    try {
      await account.disconnect();
    } catch (error) {
      console.error("A conta secundária de provisionamento não pôde ser desconectada.", error);
    }
  }
}

export async function deleteCloudTeamMember(currentUid, member, update, validateData) {
  if (!currentUid) throw new Error("Não há uma sessão autenticada para gerenciar a equipe.");
  if (!member?.authUid) throw new Error("Este membro não possui um UID Firebase associado. Remova a conta antiga pelo Firebase Console.");

  const database = getDatabase();
  const memberUid = member.authUid;
  const managerMembership = doc(database, MEMBERSHIPS_COLLECTION, currentUid);
  const memberMembership = doc(database, MEMBERSHIPS_COLLECTION, memberUid);
  const managerSnapshot = await getDoc(managerMembership);
  if (!managerSnapshot.exists()) throw new Error("Seu usuário não possui uma associação de empresa.");
  const managerData = managerSnapshot.data();
  if (managerData.active !== true || managerData.canManageUsers !== true) {
    throw new Error("Sua conta não tem permissão para remover usuários da equipe.");
  }
  const companyId = getCompanyId(managerData);

  let memberMembershipSnapshot = null;
  try {
    memberMembershipSnapshot = await getDoc(memberMembership);
  } catch (error) {
    if (error?.code !== "permission-denied") throw error;
  }
  const removeMembership = memberMembershipSnapshot?.exists()
    && memberMembershipSnapshot.data().companyId === companyId;

  const teamMemberDocument = doc(getCompanyTeamCollection(database, companyId), memberUid);
  const companyDocument = getCompanyDocument(database, companyId);
  return runTransaction(database, async (transaction) => {
    const currentManagerSnapshot = await transaction.get(managerMembership);
    const teamMemberSnapshot = await transaction.get(teamMemberDocument);
    const companySnapshot = await transaction.get(companyDocument);
    if (!currentManagerSnapshot.exists()) throw new Error("Seu usuário não possui uma associação de empresa.");
    const currentManagerData = currentManagerSnapshot.data();
    if (currentManagerData.active !== true || currentManagerData.canManageUsers !== true
      || getCompanyId(currentManagerData) !== companyId) {
      throw new Error("Sua permissão para remover usuários da equipe foi alterada.");
    }
    if (!companySnapshot.exists()) throw new Error("Os dados compartilhados da empresa não foram encontrados.");

    const current = sharedView(companySnapshot.data(), validateData);
    const containsMember = current.team.some((person) =>
      person.authUid === memberUid || person.id === member.id);
    if (!teamMemberSnapshot.exists() && !containsMember) {
      throw new Error("O membro não foi encontrado na equipe da empresa.");
    }

    const updateInput = teamMemberSnapshot.exists() && !current.team.some((person) => person.id === member.id)
      ? { ...current, team: [...current.team, { ...teamMemberSnapshot.data(), id: member.id, authUid: memberUid }] }
      : current;
    const updated = update(updateInput);
    const directoryId = teamMemberSnapshot.exists() ? teamMemberSnapshot.data().id : null;
    const next = {
      ...updated,
      team: updated.team.filter((person) =>
        person.authUid !== memberUid && person.id !== member.id && (!directoryId || person.id !== directoryId)),
    };

    transaction.set(companyDocument, sharedData(next, current));
    if (teamMemberSnapshot.exists()) transaction.delete(teamMemberDocument);
    if (removeMembership) transaction.delete(memberMembership);
    return { data: next, membershipRemoved: Boolean(removeMembership) };
  });
}

export async function updateCloudTeamMember(currentUid, memberUid, changes, fallbackMember, validateData) {
  if (!currentUid || !memberUid) throw new Error("Não há uma conta válida para editar.");
  if (typeof changes.name !== "string" || !changes.name.trim()) throw new Error("Informe o nome do usuário.");
  if (!["Administrador", "Financeiro", "Operações", "Leitura", "Membro"].includes(changes.role)) {
    throw new Error("Selecione uma função válida.");
  }

  const database = getDatabase();
  const managerMembership = doc(database, MEMBERSHIPS_COLLECTION, currentUid);
  const memberMembership = doc(database, MEMBERSHIPS_COLLECTION, memberUid);

  return runTransaction(database, async (transaction) => {
    const managerSnapshot = await transaction.get(managerMembership);
    const memberSnapshot = currentUid === memberUid
      ? managerSnapshot
      : await transaction.get(memberMembership);
    if (!managerSnapshot.exists()) throw new Error("Seu usuário não possui uma associação de empresa.");
    if (!memberSnapshot.exists()) throw new Error("O vínculo Firebase deste membro não foi encontrado.");

    const managerData = managerSnapshot.data();
    const memberData = memberSnapshot.data();
    if (managerData.active !== true || managerData.canManageUsers !== true) {
      throw new Error("Somente administradores ativos podem editar usuários da equipe.");
    }

    const companyId = getCompanyId(managerData);
    if (getCompanyId(memberData) !== companyId || memberData.active !== true) {
      throw new Error("Este usuário não pertence à empresa ou está inativo.");
    }

    const memberDocument = doc(getCompanyTeamCollection(database, companyId), memberUid);
    const companyDocument = getCompanyDocument(database, companyId);
    const memberDocumentSnapshot = await transaction.get(memberDocument);
    const companySnapshot = await transaction.get(companyDocument);
    if (!companySnapshot.exists()) throw new Error("Os dados compartilhados da empresa não foram encontrados.");

    const currentData = sharedView(companySnapshot.data(), validateData);
    const legacyMemberIndex = currentData.team.findIndex((person) => person.authUid === memberUid);
    const currentMember = memberDocumentSnapshot.exists()
      ? { ...memberDocumentSnapshot.data(), authUid: memberUid }
      : legacyMemberIndex >= 0
        ? currentData.team[legacyMemberIndex]
        : currentUid === memberUid && fallbackMember?.authUid === memberUid
          ? fallbackMember
          : null;
    if (!currentMember) throw new Error("O usuário não foi encontrado na equipe da empresa.");

    const updatedMember = {
      ...currentMember,
      name: changes.name.trim(),
      initials: getInitials(changes.name.trim()),
      role: changes.role,
      authUid: memberUid,
    };
    const membershipChanges = {
      usuario: updatedMember.name,
      canManageUsers: updatedMember.role === "Administrador",
    };

    if (memberDocumentSnapshot.exists()) {
      transaction.update(memberDocument, { name: updatedMember.name, initials: updatedMember.initials, role: updatedMember.role });
    } else {
      transaction.set(memberDocument, updatedMember);
    }
    transaction.update(memberMembership, membershipChanges);

    return {
      member: updatedMember,
      membership: { ...memberData, ...membershipChanges },
    };
  });
}

export async function updateCloudOwnAccount(uid, changes, fallbackMember, validateData) {
  if (!uid) throw new Error("Não há uma sessão autenticada para atualizar a conta.");
  if (typeof changes.name !== "string" || !changes.name.trim()) throw new Error("Informe seu nome.");
  if (typeof changes.username !== "string" || !/^[a-z0-9][a-z0-9._-]{2,63}$/.test(changes.username)) {
    throw new Error("Informe um usuário válido, com 3 a 64 caracteres.");
  }
  if (changes.role && !["Administrador", "Financeiro", "Operações", "Leitura", "Membro"].includes(changes.role)) {
    throw new Error("Selecione uma função válida.");
  }

  const database = getDatabase();
  const membershipDocument = doc(database, MEMBERSHIPS_COLLECTION, uid);

  return runTransaction(database, async (transaction) => {
    const membershipSnapshot = await transaction.get(membershipDocument);
    if (!membershipSnapshot.exists()) throw new Error("O vínculo Firebase desta conta não foi encontrado.");
    const membershipData = membershipSnapshot.data();
    if (membershipData.active !== true) throw new Error("Sua conta está inativa na empresa.");

    const companyId = getCompanyId(membershipData);
    const memberDocument = doc(getCompanyTeamCollection(database, companyId), uid);
    const companyDocument = getCompanyDocument(database, companyId);
    const memberDocumentSnapshot = await transaction.get(memberDocument);
    const companySnapshot = await transaction.get(companyDocument);
    if (!companySnapshot.exists()) throw new Error("Os dados compartilhados da empresa não foram encontrados.");

    const currentData = sharedView(companySnapshot.data(), validateData);
    const legacyMember = currentData.team.find((person) => person.authUid === uid);
    const currentMember = memberDocumentSnapshot.exists()
      ? { ...memberDocumentSnapshot.data(), authUid: uid }
      : legacyMember || (fallbackMember?.authUid === uid ? fallbackMember : null);
    if (!currentMember) throw new Error("Seu perfil não pôde ser carregado. Encerre a sessão e tente novamente.");

    if (changes.role && membershipData.canManageUsers !== true) {
      throw new Error("Somente administradores ativos podem alterar a função de um usuário.");
    }
    const role = changes.role || (membershipData.canManageUsers === true
      ? "Administrador"
      : currentMember.role === "Administrador" ? "Membro" : currentMember.role);
    const updatedMember = {
      ...currentMember,
      name: changes.name.trim(),
      initials: getInitials(changes.name.trim()),
      username: changes.username,
      role,
      authUid: uid,
    };

    const memberChanges = {
      name: updatedMember.name,
      initials: updatedMember.initials,
      username: updatedMember.username,
    };
    if (currentMember.role !== updatedMember.role) memberChanges.role = updatedMember.role;
    if (memberDocumentSnapshot.exists()) {
      transaction.update(memberDocument, memberChanges);
    } else {
      transaction.set(memberDocument, updatedMember);
    }
    const membershipChanges = {};
    if (membershipData.usuario !== updatedMember.name) membershipChanges.usuario = updatedMember.name;
    const canManageUsers = updatedMember.role === "Administrador";
    if (membershipData.canManageUsers !== canManageUsers) membershipChanges.canManageUsers = canManageUsers;
    if (Object.keys(membershipChanges).length) {
      transaction.update(membershipDocument, membershipChanges);
    }

    return {
      member: updatedMember,
      membership: { ...membershipData, ...membershipChanges },
    };
  });
}

export async function updateCloudProfilePhoto(uid, photoUrl) {
  if (!uid) throw new Error("Não há uma sessão autenticada para atualizar o perfil.");
  const database = getDatabase();
  const membershipDocument = doc(database, MEMBERSHIPS_COLLECTION, uid);
  await runTransaction(database, async (transaction) => {
    const snapshot = await transaction.get(membershipDocument);
    if (!snapshot.exists()) throw new Error("O vínculo de empresa desta conta não foi encontrado.");
    transaction.update(membershipDocument, { photoUrl });
  });
}

export function subscribeCloudData(uid, onData, onError, validateData, onMembership = () => {}) {
  if (!uid) throw new Error("Não há uma sessão autenticada para acompanhar os dados.");
  const database = getDatabase();
  const membershipDocument = doc(database, MEMBERSHIPS_COLLECTION, uid);
  let unsubscribeCompany = () => {};
  let unsubscribeServices = () => {};
  let unsubscribeTeam = () => {};
  let unsubscribeLedger = () => {};
  let ledger = null;
  let listeningLedger = false;
  let generation = 0;
  let active = true;
  let companyData = null;
  let companyServices = null;
  let companyTeam = null;
  let accountMembership = null;

  function publishData() {
    if (!companyData || companyServices === null || companyTeam === null) return;
    const team = [...companyData.team];
    const teamIndexByUserId = new Map(team.map((member, index) => [member.authUid, index]).filter(([userId]) => userId));
    for (const member of companyTeam) {
      if (teamIndexByUserId.has(member.authUid)) {
        team[teamIndexByUserId.get(member.authUid)] = member;
      } else {
        teamIndexByUserId.set(member.authUid, team.length);
        team.push(member);
      }
    }
    const directoryRole = companyTeam.find((member) => member.authUid === uid)?.role;
    const resolvedMembership = { ...accountMembership, businessRole: directoryRole };
    onMembership(resolvedMembership);
    const mayRead = getCompanyBusinessAccess(resolvedMembership).editFinance
      || resolvedMembership.businessRole === "Leitura";
    if (mayRead && !listeningLedger) {
      listeningLedger = true;
      const token = generation;
      unsubscribeLedger = onSnapshot(getLedgerDocument(database, getCompanyId(resolvedMembership)), (snapshot) => {
        if (!active || !listeningLedger || token !== generation) return;
        ledger = snapshot.exists() ? snapshot.data() : null;
        publishData();
      }, (error) => {
        if (!active || !listeningLedger || token !== generation) return;
        ledger = null;
        publishData();
        onError(error);
      });
    } else if (!mayRead && listeningLedger) {
      generation += 1;
      unsubscribeLedger();
      listeningLedger = false;
      ledger = null;
    }
    onData(withLedger(validateData({ ...companyData, team, services: companyServices }), mayRead ? ledger : null));
  }

  const unsubscribeMembership = onSnapshot(membershipDocument, (membershipSnapshot) => {
    if (!active) return;
    if (!membershipSnapshot.exists() || membershipSnapshot.data().active !== true) {
      unsubscribeCompany();
      unsubscribeServices();
      unsubscribeTeam();
      unsubscribeLedger();
      generation += 1;
      listeningLedger = false;
      ledger = null;
      onMembership(null);
      const error = new Error("O vínculo desta conta com a empresa foi removido ou está inativo.");
      error.code = "membership/not-found";
      onError(error);
      return;
    }
    accountMembership = membershipSnapshot.data();
    onMembership(accountMembership);
    let companyDocument;
    try {
      companyDocument = getCompanyDocument(database, getCompanyId(membershipSnapshot.data()));
    } catch (error) {
      onError(error);
      return;
    }

    unsubscribeCompany();
    unsubscribeServices();
    unsubscribeTeam();
    unsubscribeLedger();
    generation += 1;
    listeningLedger = false;
    ledger = null;
    companyData = null;
    companyServices = null;
    companyTeam = null;
    unsubscribeCompany = onSnapshot(companyDocument, (companySnapshot) => {
      if (!active) return;
      if (!companySnapshot.exists()) {
        onError(new Error("Os dados compartilhados da empresa não foram encontrados no Firestore."));
        return;
      }
      try {
        companyData = sharedView(companySnapshot.data(), validateData);
        if (companyServices === null && companyData.services.length) companyServices = companyData.services;
        publishData();
      } catch (error) {
        onError(error);
      }
    }, onError);
    const servicesCollection = getCompanyServicesCollection(database, getCompanyId(membershipSnapshot.data()));
    unsubscribeServices = onSnapshot(servicesCollection, (servicesSnapshot) => {
      if (!active) return;
      companyServices = servicesSnapshot.docs.map((serviceSnapshot) => ({ ...serviceSnapshot.data(), id: serviceSnapshot.id }));
      publishData();
    }, onError);
    const teamCollection = getCompanyTeamCollection(database, getCompanyId(membershipSnapshot.data()));
    unsubscribeTeam = onSnapshot(teamCollection, (teamSnapshot) => {
      if (!active) return;
      companyTeam = teamSnapshot.docs.map((teamMemberSnapshot) => ({
        ...teamMemberSnapshot.data(),
        authUid: teamMemberSnapshot.id,
      }));
      publishData();
    }, onError);
  }, onError);

  return () => {
    active = false;
    unsubscribeMembership();
    unsubscribeCompany();
    unsubscribeServices();
    unsubscribeTeam();
    unsubscribeLedger();
  };
}
