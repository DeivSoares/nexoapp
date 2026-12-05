import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore, runTransaction, serverTimestamp } from "firebase/firestore";
import { labelForReminder, reminderCandidates, reminderForContact, settledReminderKeys } from "./discord-reminder-model.mjs";
import { makeDiscordMessage, exampleReminder } from "./discord-message.mjs";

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

async function claimPreview() {
  return runTransaction(firestore, async transaction => {
    const pending = (await transaction.get(previewRef)).data();
    if (!pending || pending.status !== "queued" || !previewIdPattern.test(pending.id)
      || !(Date.now() - pending.requestedAt?.toMillis() < 115000)) return null;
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

async function validatedKeyBatch(req) {
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") return null;
  const limit = 18_000;
  if (Number(req.headers["content-length"]) > limit) { req.resume(); return null; }
  req.setTimeout(5000, () => req.destroy());
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) { req.resume(); return null; }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const keys = body?.keys;
    if (!Array.isArray(keys) || keys.length > 250 || keys.some(k => typeof k !== "string" || !/^[a-f0-9]{64}$/.test(k))) return null;
    return keys;
  } catch { return null; }
}

createServer(async (req, res) => {
  const reply = (status, data) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  };
  const path = req.url || "";
  if (req.method === "GET" && path === "/healthz" && publicBind) return reply(200, { ok: true, mode: "live", version: "history-cleanup-v7" });
  if (!timingSafeEqual(digest(req.headers.authorization || ""), expected)) return reply(401, {});
  if (req.method === "POST") {
    try {
      if (path === "/discord-reminders/settled") {
        const keys = await validatedKeyBatch(req);
        if (!keys) return reply(400, {});
        if (!keys.length) return reply(200, { settled: [] });
        const ledger = await read("finance", "main");
        if (!ledger.exists() || !Array.isArray(ledger.data().transactions)) return reply(503, {});
        return reply(200, { settled: settledReminderKeys(ledger.data().transactions, companyId, keys) });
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
    const ledger = await read("finance", "main");
    if (!ledger.exists()) return reply(503, {});
    const all = reminderCandidates(ledger.data().transactions ?? [], companyId);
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
    const clientLabel = labelForReminder(ledger.data().approvedClients, candidates[0].contactId);
    return reply(200, { ...reminder, ...(clientLabel ? { clientLabel } : {}),
      ...(template ? { message: makeDiscordMessage(template, reminder) } : {}) });
  } catch (error) {
    console.error("Não foi possível consultar lembretes:", error?.code ?? "erro");
    return reply(503, {});
  }
}).listen(port, publicBind ? "0.0.0.0" : "127.0.0.1", () => console.log("Ponte de lembretes ativa, porta " + port));
