export function canLinkMonthlyClient(entry) {
  return entry?.type === "income" && !entry.clientId
    && (entry.revenueKind === "monthly" || String(entry.category ?? "").trim().toLowerCase() === "mensalidade");
}

export function reportClientIdFor(entry) {
  return entry.clientId || entry.reportClientId || "";
}

export function linkMonthlyClient(data, expected, clientId) {
  const client = clientId && data.clients.find(item => item.id === clientId);
  if (!client) throw new Error("Selecione um cliente cadastrado.");
  const matches = data.transactions.filter(entry => entry.id === expected?.id);
  const [current] = matches;
  if (matches.length !== 1 || !canLinkMonthlyClient(current)) {
    throw new Error("Esta mensalidade não pode mais ser vinculada. Confira os lançamentos.");
  }
  if (current.reportClientId === client.id) return data;
  if ((current.reportClientId || "") !== (expected.reportClientId || "")) {
    throw new Error("O vínculo mudou desde que você abriu esta janela. Confira o cliente atual antes de editar.");
  }
  // This is an attribution for the cash report, not a recurring contract or a billing destination.
  return { ...data, transactions: data.transactions.map(entry =>
    entry === current ? { ...entry, reportClientId: client.id } : entry) };
}
