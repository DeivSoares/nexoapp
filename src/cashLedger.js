import { confirmClientRenewal, createId, getClientContracts, isReceivedRevenue } from "./data.js";
import { markCollectionReceived } from "./collectionQueue.js";
import { canLinkMonthlyClient } from "./monthlyClientLink.js";
import { setPaymentProof } from "./paymentProof.js";

export const cashCategories = ["Mensalidade", "Projeto", "Serviço", "Infraestrutura", "Ferramentas", "Outros"];

export function isCashMovement(entry) {
  return isReceivedRevenue(entry) || (entry.type === "expense" && String(entry.status || "").trim().toLowerCase() === "pago");
}

export function todayCashKey(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,"0"), String(now.getDate()).padStart(2,"0")].join("-");
}

export function cashMovementDate(entry) {
  return isReceivedRevenue(entry) ? entry.receivedDate || entry.date : entry.date;
}

function checkDate(date, now) {
  const parsed = new Date(date + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime())
    || parsed.toISOString().slice(0,10) !== date || date > todayCashKey(now)) {
    throw new Error("Informe a data em que o dinheiro entrou ou saiu, de hoje ou anterior.");
  }
}

export function saveCashMovement(data, expected, fields, now = new Date()) {
  checkDate(fields.date, now);
  let entry;
  if (expected) {
    const matches = data.transactions.filter(item => item.id === expected.id);
    [entry] = matches;
    if (matches.length !== 1 || !isCashMovement(entry)
      || ["type","date","receivedDate","amount","status","description","category","clientId","contractId","reportClientId","paymentProofUrl"].some(key => entry[key] !== expected[key])) {
      throw new Error("O lançamento mudou. Feche a janela e confira os dados antes de editar.");
    }
  }
  const managed = entry?.clientId && ["fixed","monthly"].includes(entry.revenueKind);
  const type = managed ? entry.type : fields.type;
  const amount = managed && entry.revenueKind === "fixed" ? Number(entry.amount) : Number(fields.amount);
  const description = managed && entry.revenueKind === "fixed" ? entry.description : String(fields.description || "").trim();
  const category = managed ? entry.category : fields.category;
  if (!["income","expense"].includes(type) || !Number.isFinite(amount) || amount <= 0 || !description || !category) {
    throw new Error("Informe descrição, tipo, categoria e um valor maior que zero.");
  }
  const next = {...entry, id:entry?.id || createId("t"), description, category, amount, type,
    status: entry?.type === type ? entry.status : type === "income" ? "Recebido" : "Pago",
    date: managed && entry.revenueKind === "monthly" ? entry.date : fields.date};
  if (type === "income" && managed && entry.revenueKind === "monthly") next.receivedDate = fields.date;
  else if (type === "income" && entry?.receivedDate) next.receivedDate = fields.date;
  if (type === "income") setPaymentProof(next, fields.paymentProofUrl);
  if (type === "expense") {
    delete next.paymentProofUrl;
    delete next.receivedDate;
    delete next.receivedAt;
    delete next.receivedBy;
  }
  if (!managed && !entry?.clientId) {
    next.revenueKind ||= "manual";
    delete next.reportClientId;
    if (fields.reportClientId && canLinkMonthlyClient(next)) {
      if (!data.clients.some(client => client.id === fields.reportClientId)) throw new Error("Selecione um cliente cadastrado.");
      next.reportClientId = fields.reportClientId;
    }
  }
  return {...data,transactions: entry ? data.transactions.map(item => item === entry ? next : item) : [...data.transactions,next]};
}

export function renewalChargeFor(data, client, contractId) {
  const contracts = getClientContracts(client);
  const contract = contracts.find(item => item.id === contractId);
  if (!contract) return null;
  const rows = data.transactions.filter(entry => entry.clientId === client.id && entry.type === "income"
    && entry.revenueKind === "monthly" && (entry.contractId === contract.id || (!entry.contractId && contracts[0] === contract))
    && entry.date === contract.renewal);
  return rows.length === 1 ? rows[0] : null;
}

export function renewAndRecordCash(data, clientId, contractId, expected, uid, receivedDate, now = new Date(), paymentProofUrl) {
  const client = data.clients.find(item => item.id === clientId);
  const charge = client && renewalChargeFor(data, client, contractId);
  if (!expected || !charge || charge.id !== expected.id || charge.date !== expected.date || Number(charge.amount) !== Number(expected.amount)) {
    throw new Error("Não foi possível identificar a cobrança original. Atualize a página e confira o contrato.");
  }
  const paid = markCollectionReceived(data, expected, uid, now, receivedDate, paymentProofUrl);
  const renewed = confirmClientRenewal(paid, clientId, contractId, now);
  if (renewed === paid) throw new Error("Este contrato não está disponível para renovar.");
  return renewed;
}
