import { createHash } from "node:crypto";

export function reminderWindow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map(p => [p.type, p.value]));
  if (+parts.hour < 9) return new Map();
  const today = parts.year + "-" + parts.month + "-" + parts.day;
  const later = new Date(today + "T00:00:00Z");
  later.setUTCDate(later.getUTCDate() + 3);
  const tomorrow = new Date(today + "T00:00:00Z");
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return new Map([[today, "today"], [tomorrow.toISOString().slice(0, 10), "oneDay"], [later.toISOString().slice(0, 10), "threeDays"]]);
}

function reminderKey(entry, company, timing) {
  return createHash("sha256").update(JSON.stringify([company, entry.clientId, entry.id, entry.date, timing])).digest("hex");
}

const isMonthlyInvoice = entry => entry?.type === "income" && entry.revenueKind === "monthly"
  && typeof entry.id === "string" && entry.id
  && typeof entry.clientId === "string" && /^[\w-]{1,100}$/.test(entry.clientId)
  && typeof entry.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.date);

export function settledReminderKeys(entries, company, requested) {
  const want = new Set(requested);
  const paid = new Set(), unresolved = new Set();
  for (const entry of entries) {
    if (!isMonthlyInvoice(entry)) continue;
    const isPaid = ["recebido", "pago"].includes(String(entry.status ?? "").trim().toLowerCase());
    for (const timing of ["today", "oneDay", "threeDays"]) {
      const key = reminderKey(entry,company,timing);
      if (want.has(key)) (isPaid ? paid : unresolved).add(key);
    }
  }
  return [...paid].filter(key => !unresolved.has(key));
}

export function reminderCandidates(entries, company, now = new Date()) {
  const window = reminderWindow(now);
  const seen = new Set();
  return entries.flatMap(entry => {
    const timing = window.get(entry.date);
    const status = String(entry.status ?? "").trim().toLowerCase();
    if (!timing || !isMonthlyInvoice(entry)
      || !Number.isFinite(Number(entry.amount)) || Number(entry.amount) <= 0
      || !["ativo","pendente"].includes(status) && !/^prazo \d+ dias$/.test(status)) return [];
    const key = reminderKey(entry, company, timing);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ key, contactId: entry.clientId, dueDate: entry.date, timing, settlementKey:reminderKey(entry,company,"today") }];
  });
}

export function manualReminderCandidate(entries, company, command) {
  const matching = entries.filter(entry => entry.id === command.entryId && entry.date === command.dueDate);
  if (matching.length !== 1) return null;
  const entry = matching[0];
  const status = String(entry.status ?? "").trim().toLowerCase();
  if (!isMonthlyInvoice(entry) || !Number.isFinite(Number(entry.amount)) || Number(entry.amount) <= 0
    || !["ativo","pendente","expirado","vencido","em atraso"].includes(status) && !/^prazo \d+ dias$/.test(status)) return null;
  const key = reminderKey(entry, company, "manual:" + command.id);
  return { key, contactId:entry.clientId, dueDate:entry.date, timing:"manual", settlementKey:reminderKey(entry,company,"today") };
}

export function labelForReminder(approvedClients, contactId) {
  if (!Array.isArray(approvedClients)) return "";
  const client = approvedClients.find(entry => entry?.id === contactId);
  return [client?.name, client?.company].find(value => typeof value === "string" && value.trim())
    ?.trim().slice(0, 100) || "";
}

export function reminderForContact(candidate, contact) {
  if (!contact || contact.enabled !== true || typeof contact.discordUserId !== "string" || !/^[1-9]\d{16,19}$/.test(contact.discordUserId)) return null;
  const { key, dueDate, timing, settlementKey } = candidate;
  return { key, dueDate, timing, discordUserId: contact.discordUserId, ...(settlementKey ? {settlementKey} : {}) };
}

export function parseDeliveryResult(body) {
  if (!body || typeof body !== "object" || Object.keys(body).length !== 3
    || typeof body.cycleKey !== "string" || !/^[a-f0-9]{64}$/.test(body.cycleKey)
    || !["sent","dm-blocked","delivery-unconfirmed"].includes(body.status)
    || !["today","oneDay","threeDays","manual"].includes(body.timing)) return null;
  return { cycleKey:body.cycleKey, status:body.status, timing:body.timing };
}
