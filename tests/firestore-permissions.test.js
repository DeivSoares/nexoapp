import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";

import { markCollectionReceived } from "../src/collectionQueue.js";
import { reminderCandidates } from "../discord-reminder-model.mjs";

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

test("financeiro baixa cobrança existente e a ponte não a inclui mais nos lembretes", async () => {
  const dbPath = "companies/alpha/finance/main";
  const now = new Date("2026-12-05T15:00:00Z");
  const charge = { id: "charge-test", clientId: "client-1", contractId: "contract-1", type: "income",
    revenueKind: "monthly", status: "Pendente", date: "2026-12-05", amount: 149 };
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, "discordReminderWorkers/settlement-bridge"), { companyId: "alpha", active: true });
    await updateDoc(doc(db, dbPath), { transactions: [charge] });
  });
  const ref = (uid) => doc(env.authenticatedContext(uid).firestore(), dbPath);
  const finance = env.authenticatedContext("fin").firestore();
  const readOnly = (await assertSucceeds(getDoc(ref("read")))).data();
  assert.equal(reminderCandidates(readOnly.transactions, "alpha", now).length, 1);
  const preview = markCollectionReceived(readOnly, charge, "fin", now);
  await assertFails(updateDoc(ref("read"), { transactions: preview.transactions }));
  await assertFails(updateDoc(ref("ops"), { transactions: preview.transactions }));
  await assertFails(updateDoc(ref("other"), { transactions: preview.transactions }));
  const ledgerRef = doc(finance, dbPath);
  await assertSucceeds(runTransaction(finance, async (transaction) => {
    const current = (await transaction.get(ledgerRef)).data();
    const next = markCollectionReceived(current, charge, "fin", now);
    transaction.update(ledgerRef, { transactions: next.transactions, financePlan: next.financePlan, activity: next.activity });
  }));
  const ledgerAfter = (await assertSucceeds(getDoc(ref("settlement-bridge")))).data();
  assert.equal(ledgerAfter.approvedRevision, readOnly.approvedRevision);
  assert.equal(ledgerAfter.transactions.length, 1);
  assert.equal(ledgerAfter.transactions[0].status, "Recebido");
  assert.equal(ledgerAfter.transactions[0].receivedBy, "fin");
  assert.deepEqual(reminderCandidates(ledgerAfter.transactions, "alpha", now), []);
});

test("editor exige administrador e a ponte só pode reivindicar e finalizar a prévia", async () => {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, "companyMemberships/alpha-design-admin"), {companyId:"alpha",active:true,canManageUsers:true});
    await setDoc(doc(db, "companyMemberships/alpha-other-admin"), {companyId:"alpha",active:true,canManageUsers:true});
    await setDoc(doc(db, "discordReminderWorkers/design-worker"), {companyId:"alpha",active:true});
  });
  const base = "companies/alpha/discordReminderMessage";
  const ref = (uid, name) => doc(env.authenticatedContext(uid, {email:uid === "alpha-design-admin"
    ? "deivsoares@nexoapp-b090f.firebaseapp.com" : "other@nexoapp-b090f.firebaseapp.com"}).firestore(), base + "/" + name);
  const admin = "alpha-design-admin", worker = "design-worker";
  const template = {format:"embed", title:"Vencimento", text:"Seu vencimento é hoje.", color:"#123ABC", footer:""};
  await assertFails(setDoc(ref("fin","template"),template));
  await assertFails(setDoc(ref("alpha-other-admin","template"),template));
  await assertFails(getDoc(ref("alpha-other-admin","preview")));
  await assertFails(setDoc(ref(admin,"template"),{...template, discordUserId:"123456789012345678"}));
  await assertFails(setDoc(ref(admin,"template"),{...template,text:"x".repeat(1701)}));
  await assertSucceeds(setDoc(ref(admin,"template"),template));
  await assertFails(setDoc(ref(admin,"template"),{...template,imageUrl:"http://images.example.com/banner.png"}));
  await assertSucceeds(setDoc(ref(admin,"template"),{...template,imageUrl:"https://images.example.com/banner.png",thumbnailUrl:"https://images.example.com/thumb.png"}));
  await assertSucceeds(getDoc(ref(worker,"template")));
  await assertFails(setDoc(ref(worker,"template"),template));
  const request = {id:"12345678-abcd-4321-aaaa-123456789abc",status:"queued",template,requestedBy:admin,requestedAt:serverTimestamp()};
  await assertFails(setDoc(ref("fin","preview"),{...request,requestedBy:"fin"}));
  await assertFails(setDoc(ref(admin,"preview"),{...request,recipientId:"223456789012345678"}));
  await assertFails(setDoc(ref(worker,"preview"),request));
  await assertSucceeds(setDoc(ref(admin,"preview"),request));
  await assertFails(updateDoc(ref(worker,"preview"),{status:"sent",updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref(worker,"preview"),{status:"sending",updatedAt:serverTimestamp(),template:{...template,title:"alterado"}}));
  await assertSucceeds(updateDoc(ref(worker,"preview"),{status:"sending",updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref(worker,"preview"),{status:"sending",updatedAt:serverTimestamp()}));
  const retry = {...request,id:"12345678-abcd-4321-aaaa-123456789abd"};
  await assertFails(setDoc(ref(admin,"preview"),retry));
  await assertSucceeds(updateDoc(ref(worker,"preview"),{status:"sent",updatedAt:serverTimestamp()}));
  assert.equal((await assertSucceeds(getDoc(ref(admin,"preview")))).data().status,"sent");
  await assertSucceeds(setDoc(ref(admin,"preview"),retry));
  await assertFails(getDoc(ref("other","preview")));
});


test("live billing snapshots stay current and do not expose the full client document to the worker", async ()=>{
  const base="companies/dvsweb/";
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore(), batch=writeBatch(db);
    for(const [uid,role] of [["dvs-admin","Administrador"],["dvs-ops","Operações"],["dvs-fin","Financeiro"]]){
      batch.set(doc(db,"companyMemberships",uid),{companyId:"dvsweb",active:true,canManageUsers:role==="Administrador"});
      batch.set(doc(db,base+"team/"+uid),{role});
    }
    batch.set(doc(db,"discordReminderWorkers","dvs-worker"),{companyId:"dvsweb",active:true});
    batch.set(doc(db,base+"data/main"),shared);
    await batch.commit();
  });
  const admin=env.authenticatedContext("dvs-admin").firestore();
  const ops=env.authenticatedContext("dvs-ops").firestore();
  const finance=env.authenticatedContext("dvs-fin").firestore();
  const worker=env.authenticatedContext("dvs-worker").firestore();
  const projection=base+"discordBilling/source";
  await assertSucceeds(setDoc(doc(admin,projection),{revision:0,clients:[]}));
  await assertSucceeds(getDoc(doc(worker,projection)));
  await assertFails(getDoc(doc(worker,base+"data/main")));
  await assertFails(setDoc(doc(finance,projection),{revision:0,clients:[]}));
  await assertFails(setDoc(doc(worker,projection),{revision:0,clients:[]}));
  await assertFails(setDoc(doc(ops,projection),{revision:0,clients:[]}));
  const batch=writeBatch(ops);
  batch.update(doc(ops,base+"data/main"),{clients:[{id:"one"}],billingRevision:1});
  batch.set(doc(ops,projection),{clients:[{id:"one"}],revision:1});
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDoc(doc(worker,projection)));
  await assertSucceeds(updateDoc(doc(ops,base+"data/main"),{clients:[],billingRevision:2}));
  await assertFails(getDoc(doc(worker,projection)));
});

test("apenas deivsoares com administração da empresa pode ler e editar o modelo de WhatsApp", async () => {
  const ownerEmail = "deivsoares@nexoapp-b090f.firebaseapp.com";
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, "companyMemberships/whats-owner"), { companyId: "alpha", active: true, canManageUsers: true });
    await setDoc(doc(db, "companyMemberships/whats-other-admin"), { companyId: "alpha", active: true, canManageUsers: true });
    await setDoc(doc(db, "discordReminderWorkers/whats-bot"), { companyId: "alpha", active: true });
  });
  const ref = (uid, auth, company = "alpha") => doc(env.authenticatedContext(uid, auth).firestore(), "companies", company, "whatsappCollectionMessage", "template");
  const owner = ref("whats-owner", { email: ownerEmail });
  const template = { text: "Olá {{cliente}}, envie o comprovante se já pagou." };
  await assertSucceeds(getDoc(owner));
  await assertSucceeds(setDoc(owner, template));
  await assertSucceeds(setDoc(owner, { text: "Modelo atualizado" }));
  assert.equal((await assertSucceeds(getDoc(owner))).data().text, "Modelo atualizado");
  await assertFails(setDoc(owner, { text: "" }));
  await assertFails(setDoc(owner, { text: "x".repeat(1201) }));
  await assertFails(setDoc(owner, { ...template, secret: true }));
  await assertFails(deleteDoc(owner));
  for (const denied of [
    ref("fin", { email: ownerEmail }),
    ref("whats-other-admin", { email: "outro@example.com" }),
    ref("whats-bot", {}),
    ref("whats-owner", { email: ownerEmail }, "beta"),
  ]) {
    await assertFails(getDoc(denied));
    await assertFails(setDoc(denied, template));
  }
});
