import { isReceivedRevenue } from "./data.js";
import { reportClientIdFor } from "./monthlyClientLink.js";

export function getMonthlyCashReport(transactions, clients, month) {
  const clientsById = new Map(clients.map(client => [client.id, client]));
  const groups = new Map();
  let total = 0;
  let count = 0;
  for (const entry of transactions) {
    const date = entry.receivedDate || entry.date;
    const amount = Number(entry.amount);
    if (!isReceivedRevenue(entry) || typeof date !== "string" || date.slice(0, 7) !== month || !Number.isFinite(amount)) continue;
    const clientId = reportClientIdFor(entry);
    const linked = Boolean(clientId);
    const id = linked ? "client:" + clientId : "unlinked";
    const client = linked ? clientsById.get(clientId) : null;
    if (!groups.has(id)) groups.set(id, {
      id, name: client?.name || client?.company || (linked ? "Cliente fora do cadastro" : "Sem cliente vinculado"),
      company: client?.name && client.company !== client.name ? client.company : "",
      linked, total: 0, entries: [],
    });
    const group = groups.get(id);
    group.total += amount;
    group.entries.push({ id: entry.id, date, description: entry.description || "Receita sem descrição", amount });
    total += amount;
    count++;
  }
  return { total, count, groups: [...groups.values()]
    .map(group => ({ ...group, entries: group.entries.sort((a, b) => b.date.localeCompare(a.date)) }))
    .sort((a, b) => Number(b.linked) - Number(a.linked) || b.total - a.total || a.name.localeCompare(b.name, "pt-BR")) };
}
