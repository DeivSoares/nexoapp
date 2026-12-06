import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore, onSnapshot, runTransaction, serverTimestamp, setDoc } from "firebase/firestore";
import { labelForReminder, manualReminderCandidate, parseDeliveryResult, reminderCandidates, reminderForContact, settledReminderKeys } from "./discord-reminder-model.mjs";
import { makeDiscordMessage, exampleReminder } from "./discord-message.mjs";
import { reconcileApprovedBilling } from "./src/billingReview.js";

const required = name => {
  const value = process.env[name]?.trim();
  if (!value) throw Error("Configure " + name);
  return value;
};
const token = required("ASCEND_BRIDGE_TOKEN");
if (token.length < 32) throw Error("Use um token exclusivo de pelo menos 32 caracteres.");
const digest = value => createHash("sha256").update(value).digest();
const expected = digest("Bearer " + token);
const companyId = required("ASCEND_BRIDGE_COMPANY");
if (!/^[\w-]{1,100}$/.test(companyId)) throw Error("Empresa inválida.");
const port = Number(process.env.ASCEND_BRIDGE_PORT || 5288);
const publicBind = process.env.ASCEND_BRIDGE_PUBLIC_BIND === "true";
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Porta inválida.");
const projectId = required("VITE_FIREBASE_PROJECT_ID");
const firebase = initializeApp({ apiKey: required("VITE_FIREBASE_API_KEY"), projectId });
const auth = getAuth(firebase);
const firestore = getFirestore(firebase);
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
if (projectId.startsWith("demo-") || authHost || firestoreHost) {
  const local = /^127\.0\.0\.1:\d+$/;
  if (!projectId.startsWith("demo-") || !local.test(authHost || "") || !local.test(firestoreHost || "")) {
    throw Error("O teste exige um projeto demo-* e os dois emuladores em 127.0.0.1.");
  }
  connectAuthEmulator(auth, "http://" + authHost, { disableWarnings: true });
  connectFirestoreEmulator(firestore, "127.0.0.1", Number(firestoreHost.split(":")[1]));
}
await signInWithEmailAndPassword(auth, required("ASCEND_BRIDGE_EMAIL"), required("ASCEND_BRIDGE_PASSWORD"));
const read = (...segments) => getDocFromServer(doc(firestore, "companies", companyId, ...segments));

const previewRef = doc(firestore, "companies", companyId, "discordReminderMessage", "preview");
const previewIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function freshPreview(pending) {
  return pending?.status === "queued" && previewIdPattern.test(pending.id)
    && Date.now() - pending.requestedAt?.toMillis() < 115000;
}

// One narrow listener per control document. Idle bot requests never read Firestore.
// The snapshot is only a hint; each real claim is still validated in a transaction.
function watchControl(ref) {
  let value, ready = false, delay = 60_000;
  function listen() {
    onSnapshot(ref, { includeMetadataChanges: true }, snapshot => {
      ready = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
      value = ready ? snapshot.data() : undefined;
      if (ready) delay = 60_000;
    }, error => {
      ready = false;
      value = undefined;
      console.warn("Escuta de controles Discord interrompida:", error?.code ?? "erro");
      setTimeout(listen, delay).unref();
      delay = Math.min(900_000, delay * 2);
    });
  }
  listen();
  return () => ready ? value : undefined;
}
const previewHint = watchControl(previewRef);

async function claimPreview() {
  const hint = previewHint();
  if (!freshPreview(hint)) return null;
  return runTransaction(firestore, async transaction => {
    const pending = (await transaction.get(previewRef)).data();
    if (!freshPreview(pending) || pending.id !== hint.id) return null;
    const message = makeDiscordMessage(pending.template, exampleReminder, true);
    transaction.update(previewRef, { status: "sending", updatedAt: serverTimestamp() });
    return { id: pending.id, message };
  });
}

async function closePreview(id, status) {
  return runTransaction(firestore, async transaction => {
    const pending = (await transaction.get(previewRef)).data();
    if (!pending || pending.id !== id || pending.status !== "sending") return false;
    transaction.update(previewRef, { status, updatedAt: serverTimestamp() });
    return true;
  });
}

const actionRef = doc(firestore, "companies", companyId, "discordReminderMessage", "action");
const actionHint = watchControl(actionRef);
const actionStatuses = new Set(["sent", "report-unconfirmed", "not-eligible", "filtered", "dm-blocked", "delivery-unconfirmed", "failed", "cleared"]);

function freshAction(pending, status) {
  const at = pending?.requestedAt?.toMillis?.();
  return pending?.status === status && previewIdPattern.test(pending.id)
    && ["manual","clear"].includes(pending.kind) && Number.isFinite(at) && Date.now() - at < 115000;
}

async function claimAction(includeManual) {
  const hint = actionHint();
  if (!freshAction(hint, "queued") || (hint.kind === "manual" && !includeManual)) return null;
  return runTransaction(firestore, async transaction => {
    const pending = (await transaction.get(actionRef)).data();
    if (!freshAction(pending, "queued") || pending.id !== hint.id || (pending.kind === "manual" && !includeManual)) return null;
    transaction.update(actionRef, { status:"sending", updatedAt:serverTimestamp() });
    return { id:pending.id, kind:pending.kind, requestedAt:pending.requestedAt.toDate().toISOString() };
  });
}

async function closeAction(id, status) {
  return runTransaction(firestore, async transaction => {
    const pending = (await transaction.get(actionRef)).data();
    if (!pending || pending.id !== id || pending.status !== "sending") return false;
    transaction.update(actionRef, { status, updatedAt:serverTimestamp() });
    return true;
  });
}

async function readLiveBilling() {
  const [ledgerSnap,sourceSnap] = await Promise.all([read("finance", "main"),read("discordBilling","source")]);
  const ledger = ledgerSnap.data();
  const source = sourceSnap.data();
  if (!Array.isArray(ledger?.transactions) || !Array.isArray(ledger?.approvedClients) || !Array.isArray(source?.clients))
    throw Error("Abra o Ascend como administrador para sincronizar a origem das cobranças.");
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA",{
    timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit",
  }).formatToParts(new Date()).map(part=>[part.type,part.value]));
  return reconcileApprovedBilling(ledger,source.clients,new Date(+parts.year,+parts.month-1,+parts.day));
}

async function resolveManual(id) {
  const pending = (await getDocFromServer(actionRef)).data();
  if (!freshAction(pending,"sending") || pending.kind !== "manual" || pending.id !== id) return null;
  const ledger = await readLiveBilling();
  const candidate = manualReminderCandidate(ledger.transactions,companyId,pending);
  if (!candidate) return null;
  const reminder = reminderForContact(candidate,(await read("discordReminderContacts",candidate.contactId)).data());
  if (!reminder) return null;
  const template = (await read("discordReminderMessage","template")).data();
  const clientLabel = labelForReminder(ledger.approvedClients,candidate.contactId);
  return { ...reminder, ...(clientLabel ? {clientLabel} : {}),
    ...(template ? {message:makeDiscordMessage(template,reminder)} : {}) };
}

async function parseJson(req, limit) {
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") return null;
  if (Number(req.headers["content-length"]) > limit) { req.resume(); return null; }
  req.setTimeout(5000, () => req.destroy());
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) { req.resume(); return null; }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { return null; }
}

async function validatedKeyBatch(req) {
  const body = await parseJson(req, 18_000);
  const keys = body?.keys;
  if (!Array.isArray(keys) || keys.length > 250 || keys.some(k => typeof k !== "string" || !/^[a-f0-9]{64}$/.test(k))) return null;
  return keys;
}

createServer(async (req, res) => {
  const reply = (status, data) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  };
  const path = req.url || "";
  if (req.method === "GET" && path === "/healthz" && publicBind) return reply(200, { ok: true, mode: "live", version: "finance-delivery-v11" });
  if (!timingSafeEqual(digest(req.headers.authorization || ""), expected)) return reply(401, {});
  if (req.method === "POST") {
    try {
      if (path === "/discord-reminders/delivery") {
        const report = parseDeliveryResult(await parseJson(req, 512));
        if (!report) return reply(400, {});
        const { cycleKey, status, timing } = report;
        await setDoc(doc(firestore,"companies",companyId,"discordReminderDelivery",cycleKey),
          {status,timing,recordedAt:serverTimestamp()});
        return reply(200, {ok:true});
      }
      if (path === "/discord-reminders/settled") {
        const keys = await validatedKeyBatch(req);
        if (!keys) return reply(400, {});
        if (!keys.length) return reply(200, { settled: [] });
        const ledger = await read("finance", "main");
        if (!ledger.exists() || !Array.isArray(ledger.data().transactions)) return reply(503, {});
        return reply(200, { settled: settledReminderKeys(ledger.data().transactions, companyId, keys) });
      }
      if (path === "/discord-action/claim" || path === "/discord-action/claim-clear") {
        return reply(200, {action:await claimAction(path.endsWith("/claim"))});
      }
      const resolve = /^\/discord-action\/resolve\/([a-f0-9-]{36})$/.exec(path);
      if (resolve && previewIdPattern.test(resolve[1])) {
        const reminder = await resolveManual(resolve[1]);
        return reminder ? reply(200,{reminder}) : reply(404,{});
      }
      const action = /^\/discord-action\/([a-f0-9-]{36})\/([a-z-]+)$/.exec(path);
      if (action && previewIdPattern.test(action[1]) && actionStatuses.has(action[2])) {
        return reply(await closeAction(action[1],action[2]) ? 200 : 404,{});
      }
      if (path === "/discord-preview/claim") return reply(200, { preview: await claimPreview() });
      const match = /^\/discord-preview\/([a-f0-9-]{36})\/(sent|dm-blocked|image-failed|failed)$/.exec(path);
      if (match && previewIdPattern.test(match[1])) return reply(await closePreview(match[1], match[2]) ? 200 : 404, {});
      return reply(404, {});
    } catch (error) {
      console.error("Não foi possível atualizar o teste Discord:", error?.code ?? "erro");
      return reply(503, {});
    }
  }
  if (req.method !== "GET" || !/^\/discord-reminders(?:\/[a-f0-9]{64})?$/.test(path)) return reply(404, {});
  try {
    const ledger = await readLiveBilling();
    const all = reminderCandidates(ledger.transactions, companyId);
    const key = path.split("/")[2];
    const candidates = key ? all.filter(item => item.key === key) : all;
    const byContact = new Map();
    for (const item of candidates) {
      if (!byContact.has(item.contactId)) {
        byContact.set(item.contactId, read("discordReminderContacts", item.contactId).then(s => s.data()));
      }
    }
    const reminders = (await Promise.all(candidates.map(async item => reminderForContact(item, await byContact.get(item.contactId))))).filter(Boolean);
    if (!key) return reply(200, { reminders });
    if (!reminders.length) return reply(404, {});
    const template = (await read("discordReminderMessage", "template")).data();
    const reminder = reminders[0];
    const clientLabel = labelForReminder(ledger.approvedClients, candidates[0].contactId);
    return reply(200, { ...reminder, ...(clientLabel ? { clientLabel } : {}),
      ...(template ? { message: makeDiscordMessage(template, reminder) } : {}) });
  } catch (error) {
    console.error("Não foi possível consultar lembretes:", error?.code ?? "erro");
    return reply(503, {});
  }
}).listen(port, publicBind ? "0.0.0.0" : "127.0.0.1", () => console.log("Ponte de lembretes ativa, porta " + port));
