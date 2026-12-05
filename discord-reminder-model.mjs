import { createHash } from "node:crypto";

export function reminderWindow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map(p => [p.type, p.value]));
  if (+parts.hour < 9) return new Map();
  const today = parts.year + "-" + parts.month + "-" + parts.day;
  const later = new Date(today + "T00:00:00Z");
  later.setUTCDate(later.getUTCDate() + 3);
  return new Map([[today, "today"], [later.toISOString().slice(0, 10), "threeDays"]]);
}

export function reminderCandidates(entries, company, now = new Date()) {
  const window = reminderWindow(now);
  const seen = new Set();
  return entries.flatMap(entry => {
    const timing = window.get(entry.date);
    const status = String(entry.status ?? "").trim().toLowerCase();
    if (!timing || typeof entry.id !== "string" || !entry.id || typeof entry.clientId !== "string"
      || !/^[\w-]{1,100}$/.test(entry.clientId) || entry.type !== "income" || entry.revenueKind !== "monthly"
      || !Number.isFinite(Number(entry.amount)) || Number(entry.amount) <= 0
      || !["ativo","pendente"].includes(status) && !/^prazo \d+ dias$/.test(status)) return [];
    const key = createHash("sha256").update(JSON.stringify([company, entry.clientId, entry.id, entry.date, timing])).digest("hex");
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ key, contactId: entry.clientId, dueDate: entry.date, timing }];
  });
}

export function reminderForContact(candidate, contact) {
  if (!contact || contact.enabled !== true || typeof contact.discordUserId !== "string" || !/^[1-9]\d{16,19}$/.test(contact.discordUserId)) return null;
  const { key, dueDate, timing } = candidate;
  return { key, dueDate, timing, discordUserId: contact.discordUserId };
}
