import { formatCurrency } from "./data.js";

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

export function collectionQueue(transactions, clients, today = new Date()) {
  const dateKey = dayKey(today);
  const byId = new Map(clients.map((client) => [client.id, client]));
  return transactions.flatMap((entry) => {
    const status = normalizeStatus(entry.status);
    const amount = Number(entry.amount);
    if (entry.type !== "income" || !Number.isFinite(amount) || amount <= 0
      || !validDate(entry.date) || entry.date > dateKey) return [];
    if (!(status === "pendente" || status === "expirado" || /^prazo \d+ dias$/.test(status)
      || (status === "ativo" && entry.revenueKind === "monthly"))) return [];
    const client = byId.get(entry.clientId);
    return [{ ...entry, amount, due: entry.date === dateKey ? "today" : "overdue",
      clientName: client?.name || client?.company || "",
      whatsapp: client?.whatsapp || "" }];
  }).sort((a, b) => a.date.localeCompare(b.date));
}

export function collectionWhatsAppUrl(item) {
  const raw = String(item.whatsapp ?? "").trim();
  if (!/^\+?[\d\s().-]+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  const phone = raw.startsWith("+") || /^55\d{10,11}$/.test(digits) ? digits
    : /^\d{10,11}$/.test(digits) ? "55" + digits : "";
  if (!/^[1-9]\d{7,14}$/.test(phone) || (phone.startsWith("55") && !/^55[1-9]\d[2-9]\d{7,8}$/.test(phone))) return null;
  const date = item.date.split("-").reverse().join("/");
  const hello = item.clientName ? "Olá, " + item.clientName + "! " : "Olá! ";
  const description = item.description ? " referente a " + item.description : "";
  const message = hello + "Passando para lembrar do pagamento" + description + ", no valor de " + formatCurrency(item.amount)
    + ", com vencimento em " + date + ". Se já realizou o pagamento, por favor, envie o comprovante por aqui para que possamos confirmar. Obrigado!";
  return "https://wa.me/" + phone + "?text=" + encodeURIComponent(message);
}
