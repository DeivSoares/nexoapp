import { isReceivedRevenue } from "./data.js";
import { setPaymentProof } from "./paymentProof.js";
import { DEFAULT_WHATSAPP_TEMPLATE, renderWhatsAppMessage } from "./whatsAppMessage.js";

function dayKey(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeStatus(status) {
  return String(status ?? "").trim().toLocaleLowerCase("pt-BR");
}

export function canMarkCollectionReceived(entry) {
  const status = normalizeStatus(entry.status);
  const amount = Number(entry.amount);
  return entry.type === "income" && Number.isFinite(amount) && amount > 0
    && validDate(entry.date)
    && (status === "pendente" || status === "expirado" || /^prazo \d+ dias$/.test(status)
      || (status === "ativo" && entry.revenueKind === "monthly"));
}

export function markCollectionReceived(data, expected, receivedBy, now = new Date(), receivedDate = dayKey(now), paymentProofUrl) {
  if (!expected?.id || typeof receivedBy !== "string" || !receivedBy) throw new Error("Cobrança ou responsável inválido.");
  const matches = data.transactions.filter(entry => entry.id === expected.id);
  if (matches.length !== 1) throw new Error("A cobrança mudou ou não existe mais. Confira a fila antes de tentar novamente.");
  const [entry] = matches;
  if (isReceivedRevenue(entry)) return data;
  if (!validDate(receivedDate) || receivedDate > dayKey(now)) {
    throw new Error("Informe uma data de recebimento válida, de hoje ou anterior.");
  }
  if (!canMarkCollectionReceived(entry) || entry.date !== expected.date
    || Number(entry.amount) !== Number(expected.amount) || entry.clientId !== expected.clientId
    || entry.contractId !== expected.contractId || entry.revenueKind !== expected.revenueKind) {
    throw new Error("A cobrança mudou. Confira os dados atualizados antes de confirmar.");
  }
  const received = { ...entry, status: "Recebido", receivedDate, receivedAt: now.toISOString(), receivedBy };
  setPaymentProof(received, paymentProofUrl);
  return { ...data, transactions: data.transactions.map(item => item === entry ? received : item) };
}

export function collectionQueue(transactions, clients, today = new Date()) {
  const dateKey = dayKey(today);
  const byId = new Map(clients.map((client) => [client.id, client]));
  return transactions.flatMap((entry) => {
    if (!canMarkCollectionReceived(entry) || entry.date > dateKey) return [];
    const amount = Number(entry.amount);
    const client = byId.get(entry.clientId);
    return [{ ...entry, amount, due: entry.date === dateKey ? "today" : "overdue",
      clientName: client?.name || client?.company || "",
      whatsapp: client?.whatsapp || "" }];
  }).sort((a, b) => a.date.localeCompare(b.date));
}

export function financeWhatsAppUrl(entry, client, template) {
  if (!template || !entry.clientId || client?.id !== entry.clientId || !canMarkCollectionReceived(entry)) return null;
  return collectionWhatsAppUrl({ ...entry, clientName: client.name || client.company, whatsapp: client.whatsapp }, template);
}

export function collectionWhatsAppUrl(item, template = DEFAULT_WHATSAPP_TEMPLATE) {
  const raw = String(item.whatsapp ?? "").trim();
  if (!/^\+?[\d\s().-]+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  const phone = raw.startsWith("+") || /^55\d{10,11}$/.test(digits) ? digits
    : /^\d{10,11}$/.test(digits) ? "55" + digits : "";
  if (!/^[1-9]\d{7,14}$/.test(phone) || (phone.startsWith("55") && !/^55[1-9]\d[2-9]\d{7,8}$/.test(phone))) return null;
  const message = renderWhatsAppMessage(template, item);
  const query = new URLSearchParams({ text: message }).toString().replaceAll("+", "%20");
  return "https://wa.me/" + phone + "?" + query;
}
