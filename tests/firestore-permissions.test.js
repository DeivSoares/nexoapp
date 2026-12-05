import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";

const projectId = "demo-nexo-permissions";
const shared = { schemaVersion: 2, billingRevision: 0, clients: [], services: [], team: [], activity: [] };
const ledger = { transactions: [], financePlan: {}, activity: [], approvedRevision: 0, approvedClients: [] };
const legacy = { clients: [], services: [], team: [], activity: [], transactions: [] };
let env;

before(async () => {
  const address = process.env.FIRESTORE_EMULATOR_HOST;
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(address || "")) throw new Error("Apenas o emulador local pode executar este teste.");
  const [host, port] = address.split(":");
  env = await initializeTestEnvironment({ projectId, firestore: {
    host, port: Number(port), rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"),
  } });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const batch = writeBatch(db);
    const people = [
      ["ops", "alpha", "Operações"], ["fin", "alpha", "Financeiro"], ["read", "alpha", "Leitura"],
      ["other", "beta", "Financeiro"], ["migration", "legacy", "Administrador"], ["legacy-ops", "legacy", "Operações"],
    ];
    for (const [uid, companyId, role] of people) {
      batch.set(doc(db, "companyMemberships", uid), { companyId, active: true, canManageUsers: role === "Administrador" });
      batch.set(doc(db, "companies", companyId, "team", uid), { role });
    }
    batch.set(doc(db, "companies/alpha/data/main"), shared);
    batch.set(doc(db, "companies/alpha/finance/main"), ledger);
    batch.set(doc(db, "companies/legacy/data/main"), legacy);
    await batch.commit();
  });
});
after(async () => { await env?.cleanup(); });

test("financial records are readable by authorized company members only", async () => {
  const ref = (uid) => doc(env.authenticatedContext(uid).firestore(), "companies/alpha/finance/main");
  await assertSucceeds(getDoc(ref("fin")));
  await assertSucceeds(getDoc(ref("read")));
  await assertFails(getDoc(ref("ops")));
  await assertFails(getDoc(ref("other")));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "companies/alpha/finance/main")));
});

test("operations submit changes and finance approves the matching revision", async () => {
  const ops = env.authenticatedContext("ops").firestore();
  const fin = env.authenticatedContext("fin").firestore();
  const read = env.authenticatedContext("read").firestore();
  const ledgerRef = doc(fin, "companies/alpha/finance/main");
  await assertFails(updateDoc(doc(read, "companies/alpha/finance/main"), { transactions: [] }));
  await assertSucceeds(updateDoc(doc(ops, "companies/alpha/data/main"), { clients: [{ id: "demo-client" }], billingRevision: 1 }));
  await assertSucceeds(updateDoc(ledgerRef, {
    approvedRevision: 1, approvedClients: [{ id: "demo-client" }], approvedBy: "fin", approvedAt: serverTimestamp(),
  }));
  const result = await assertSucceeds(getDoc(ledgerRef));
  assert.equal(result.data().approvedRevision, 1);
});

test("migration replaces the shared legacy document and saves a restricted backup", async () => {
  const admin = env.authenticatedContext("migration").firestore();
  const ops = env.authenticatedContext("legacy-ops").firestore();
  await assertFails(getDoc(doc(ops, "companies/legacy/data/main")));
  const batch = writeBatch(admin);
  batch.set(doc(admin, "companies/legacy/finance/legacyBackup"), legacy);
  batch.set(doc(admin, "companies/legacy/finance/main"), ledger);
  batch.set(doc(admin, "companies/legacy/data/main"), shared);
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDoc(doc(ops, "companies/legacy/data/main")));
  await assertFails(getDoc(doc(ops, "companies/legacy/finance/legacyBackup")));
});

test("discord bridge is read-only, bound to one company and requires authorized reminder contacts", async () => {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, "discordReminderWorkers/bridge"), { companyId: "alpha", active: true });
    await setDoc(doc(db, "companies/beta/finance/main"), ledger);
  });
  const bridge = env.authenticatedContext("bridge").firestore();
  const finance = env.authenticatedContext("fin").firestore();
  const ops = env.authenticatedContext("ops").firestore();
  const pref = db => doc(db, "companies/alpha/discordReminderContacts/client-1");
  const consent = { discordUserId:"123456789012345678", enabled:true, recordedBy:"fin", recordedAt:serverTimestamp() };
  await assertFails(setDoc(pref(ops), {...consent, recordedBy:"ops"}));
  await assertFails(setDoc(pref(finance), {...consent, enabled:false}));
  await assertSucceeds(setDoc(pref(finance), consent));
  await assertSucceeds(getDoc(pref(bridge)));
  await assertFails(setDoc(pref(bridge), {...consent, recordedBy:"bridge"}));
  await assertFails(getDoc(doc(bridge, "companies/alpha/data/main")));
  await assertFails(getDoc(doc(bridge, "companies/beta/finance/main")));
  await assertFails(getDoc(doc(bridge, "discordReminderWorkers/bridge")));
  await assertSucceeds(getDoc(doc(bridge, "companies/alpha/finance/main")));
  await assertFails(updateDoc(doc(bridge, "companies/alpha/finance/main"), { transactions: [] }));
  await assertSucceeds(deleteDoc(pref(finance)));
  assert.equal((await assertSucceeds(getDoc(pref(bridge)))).exists(), false);
});
