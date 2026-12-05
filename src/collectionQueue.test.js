import test from "node:test";
import assert from "node:assert/strict";
import { collectionQueue, collectionWhatsAppUrl } from "./collectionQueue.js";

const entry = { id: "a", type: "income", status: "Pendente", amount: 100, date: "2026-12-05", clientId: "c", description: "Serviço & manutenção" };
const clients = [{ id: "c", name: "Cliente fictício", whatsapp: "(11) 99999-0000" }];
test("mostra cobranças abertas de hoje ou em atraso, sem despesas, pagas ou futuras", () => {
  const rows = collectionQueue([
    entry,
    { ...entry, id: "old", status: "Expirado", date: "2026-12-01" },
    { ...entry, id: "monthly", status: "Ativo", revenueKind: "monthly" },
    { ...entry, id: "paid", status: "Pago" },
    { ...entry, id: "received", status: "Recebido" },
    { ...entry, id: "cancelled", status: "Cancelado" },
    { ...entry, id: "future", date: "2026-12-06" },
    { ...entry, id: "bad-date", date: "2026-11-31" },
    { ...entry, id: "expense", type: "expense" },
    { ...entry, id: "zero", amount: 0 },
  ], clients, new Date(2026, 11, 5, 12));
  assert.deepEqual(rows.map(row => [row.id, row.due]), [["old","overdue"],["a","today"],["monthly","today"]]);
});
test("gera link direto com texto codificado e não cria link com número inválido", () => {
  const item = { ...entry, clientName: clients[0].name, whatsapp: clients[0].whatsapp };
  const url = new URL(collectionWhatsAppUrl(item));
  assert.equal(url.origin, "https://wa.me");
  assert.equal(url.pathname, "/5511999990000");
  assert.match(url.searchParams.get("text"), /Cliente fictício.*Serviço & manutenção.*100,00.*05\/12\/2026/);
  assert.ok(url.searchParams.get("text").includes("Se já realizou o pagamento, por favor, envie o comprovante por aqui para que possamos confirmar."));
  assert.equal(collectionWhatsAppUrl({ ...item, whatsapp: "12345" }), null);
  assert.equal(collectionWhatsAppUrl({ ...item, whatsapp: "https://example.com" }), null);
  assert.equal(new URL(collectionWhatsAppUrl({ ...item, whatsapp: "+1 (202) 555-0100" })).pathname, "/12025550100");
});
