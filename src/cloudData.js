import { collection, deleteDoc, doc, getDoc, getDocs, getFirestore, onSnapshot, query, runTransaction, setDoc, updateDoc } from "firebase/firestore";
import { firebaseApp } from "./firebase.js";
import { createCompanyMembership, resolveTeamCompanyId } from "./membership.js";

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
  const initialMembers = validateData(companySnapshot.data()).team.filter((member) =>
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
    const currentMembers = validateData(companySnapshot.data()).team.filter((member) =>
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

    const companyDocument = getCompanyDocument(database, getCompanyId(membershipSnapshot.data()));
    const companySnapshot = await transaction.get(companyDocument);
    if (companySnapshot.exists()) {
      const data = validateData(companySnapshot.data());
      if (data.services.length) {
        const servicesCollection = getCompanyServicesCollection(database, getCompanyId(membershipSnapshot.data()));
        const services = data.services.map((service) => {
          const serviceId = typeof service.id === "string" && service.id
            ? service.id
            : `service-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
          return { ...service, id: serviceId };
        });
        const uniqueServices = [...new Map(services.map((service) => [service.id, service])).values()];
        const serviceDocuments = uniqueServices.map((service) => doc(servicesCollection, service.id));
        const serviceSnapshots = await Promise.all(serviceDocuments.map((serviceDocument) =>
          transaction.get(serviceDocument)));
        uniqueServices.forEach((service, index) => {
          if (!serviceSnapshots[index].exists()) transaction.set(serviceDocuments[index], service);
        });
        const migratedData = { ...data, services: [] };
        transaction.set(companyDocument, migratedData);
        return migratedData;
      }
      return data;
    }

    const legacySnapshot = await transaction.get(legacyDocument);
    const initialData = legacySnapshot.exists()
      ? validateData(legacySnapshot.data())
      : loadFallback();
    const { services = [], ...companyData } = initialData;
    transaction.set(companyDocument, { ...companyData, services: [] });
    for (const service of services) {
      const serviceId = typeof service.id === "string" && service.id ? service.id : `service-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
      transaction.set(doc(getCompanyServicesCollection(database, getCompanyId(membershipSnapshot.data())), serviceId), { ...service, id: serviceId });
    }
    createdCompanyData = true;
    return initialData;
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

    const currentData = validateData(companySnapshot.data());
    const currentService = { ...serviceSnapshot.data(), id: serviceSnapshot.id };
    const nextData = updateClients(currentData, currentService, changes);
    transaction.update(serviceDocument, changes);
    if (nextData !== currentData) transaction.set(companyDocument, nextData);
  });
}

export async function deleteCloudService(uid, serviceId) {
  if (!uid) throw new Error("Não há uma sessão autenticada para excluir o serviço.");
  const database = getDatabase();
  const membershipSnapshot = await getDoc(doc(database, MEMBERSHIPS_COLLECTION, uid));
  if (!membershipSnapshot.exists()) throw new Error("Esta conta não está vinculada a uma empresa.");
  await deleteDoc(doc(getCompanyServicesCollection(database, getCompanyId(membershipSnapshot.data())), serviceId));
}

export async function updateCloudData(uid, update, validateData) {
  if (!uid) throw new Error("Não há uma sessão autenticada para salvar os dados.");
  const database = getDatabase();
  const membershipDocument = doc(database, MEMBERSHIPS_COLLECTION, uid);

  return runTransaction(database, async (transaction) => {
    const membershipSnapshot = await transaction.get(membershipDocument);
    if (!membershipSnapshot.exists()) {
      throw new Error("Esta conta não está vinculada a uma empresa. Peça ao administrador para configurar companyMemberships no Firestore.");
    }
    const companyDocument = getCompanyDocument(database, getCompanyId(membershipSnapshot.data()));
    const companySnapshot = await transaction.get(companyDocument);
    if (!companySnapshot.exists()) throw new Error("Os dados da empresa ainda não foram inicializados no Firestore.");

    const current = validateData(companySnapshot.data());
    const next = update(current);
    if (next === current) return { data: current, changed: false };
    transaction.set(companyDocument, next);
    return { data: next, changed: true };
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

      const current = validateData(companySnapshot.data());
      const next = update(current, { ...member, authUid: newUid });
      transaction.set(newMembership, newMembershipData);
      transaction.set(companyDocument, next);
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

    const current = validateData(companySnapshot.data());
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

    transaction.set(companyDocument, next);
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

    const currentData = validateData(companySnapshot.data());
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

    const currentData = validateData(companySnapshot.data());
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
  let active = true;
  let companyData = null;
  let companyServices = null;
  let companyTeam = null;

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
    onData(validateData({ ...companyData, team, services: companyServices }));
  }

  const unsubscribeMembership = onSnapshot(membershipDocument, (membershipSnapshot) => {
    if (!active) return;
    if (!membershipSnapshot.exists()) {
      const error = new Error("O vínculo desta conta com a empresa foi removido.");
      error.code = "membership/not-found";
      onError(error);
      return;
    }
    onMembership(membershipSnapshot.data());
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
        companyData = validateData(companySnapshot.data());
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
  };
}
