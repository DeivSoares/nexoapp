import { isReceivedRevenue, getClientContracts, removeClientRevenue, syncClientRevenue } from "./data.js";

export function billingSnapshot(clients) {
  if (!Array.isArray(clients)) throw new Error("A lista de clientes está inválida.");
  const ids = new Set();
  return clients.map((client) => {
    if (typeof client.id !== "string" || !client.id || ids.has(client.id)) {
      throw new Error("A revisão encontrou um cliente sem identificador único.");
    }
    ids.add(client.id);
    const contractIds = new Set();
    const contracts = getClientContracts(client).map((contract) => {
      const monthly = Number(contract.monthly);
      const entryAmount = Number(contract.entryAmount);
      if (typeof contract.id !== "string" || !contract.id || contractIds.has(contract.id)
        || !Number.isFinite(monthly) || monthly < 0 || !Number.isFinite(entryAmount) || entryAmount < 0) {
        throw new Error("A revisão encontrou um contrato com valores ou identificador inválidos.");
      }
      contractIds.add(contract.id);
      return {
        id: contract.id,
        plan: String(contract.plan || ""),
        monthly,
        entryAmount,
        renewal: String(contract.renewal || ""),
        status: String(contract.status || ""),
        revenueExclusions: (Array.isArray(contract.revenueExclusions) ? contract.revenueExclusions : [])
          .filter((value) => typeof value === "string"),
      };
    });
    return {
      id: client.id,
      name: String(client.name || ""),
      company: String(client.company || ""),
      contracts,
      revenueExclusions: (Array.isArray(client.revenueExclusions) ? client.revenueExclusions : [])
        .filter((value) => typeof value === "string"),
    };
  });
}

export function getBillingChanges(previous, next) {
  const oldById = new Map(previous.map((client) => [client.id, client]));
  const newById = new Map(next.map((client) => [client.id, client]));
  return [...new Set([...oldById.keys(), ...newById.keys()])].flatMap((id) => {
    const before = oldById.get(id) || null;
    const after = newById.get(id) || null;
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ id, before, after }];
  });
}

export function reconcileApprovedBilling(ledger, clients, today = new Date()) {
  const next = billingSnapshot(clients);
  const changes = getBillingChanges(ledger.approvedClients, next);
  let transactions = ledger.transactions;
  for (const { before, after } of changes) {
    if (before && !after) {
      transactions = removeClientRevenue(transactions, before);
    } else if (after) {
      const ids = new Set(after.contracts.map((contract) => contract.id));
      transactions = transactions.flatMap((entry) => {
        if (entry.clientId !== after.id || !entry.contractId || ids.has(entry.contractId)) return [entry];
        if (entry.revenueKind === "monthly") return isReceivedRevenue(entry) ? [entry] : [];
        if (entry.revenueKind !== "fixed") return [entry];
        const { clientId, contractId, revenueKind, ...history } = entry;
        return [history];
      });
      transactions = syncClientRevenue(transactions, after, today);
    }
  }
  const storedIds = new Set(ledger.transactions.map(item => item.id));
  // Unsaved rows must keep the same ID in the browser, the worker and a later transaction.
  // IDs of existing rows, including payment history and sent Discord keys, never change.
  transactions = transactions.map(item => storedIds.has(item.id) ? item : {
    ...item, id: "auto:" + JSON.stringify([item.clientId, item.contractId, item.revenueKind, item.revenueKind === "monthly" ? item.date : "fixed"]),
  });
  return { ...ledger, transactions, approvedClients: next };
}
