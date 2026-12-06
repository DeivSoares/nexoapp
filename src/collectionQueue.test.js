import test from "node:test";
import assert from "node:assert/strict";
import { collectionQueue, collectionWhatsAppUrl, markCollectionReceived } from "./collectionQueue.js";
import { getConfirmedIncome, getRevenueTotal, syncClientRenewalStatuses } from "./data.js";
import { getMonthlyCashReport } from "./monthlyCashReport.js";
import { reconcileApprovedBilling } from "./billingReview.js";
import { reminderCandidates } from "../discord-reminder-model.mjs";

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
  assert.match(url.searchParams.get("text"), /Cliente fictício.*Serviço & manutenção.*100,00.*05\/12\/2026/s);
  assert.ok(url.searchParams.get("text").includes("Se já realizou o pagamento, por favor, envie o comprovante por aqui para que possamos confirmar."));
  assert.equal(collectionWhatsAppUrl({ ...item, whatsapp: "12345" }), null);
  assert.equal(collectionWhatsAppUrl({ ...item, whatsapp: "https://example.com" }), null);
  assert.equal(new URL(collectionWhatsAppUrl({ ...item, whatsapp: "+1 (202) 555-0100" })).pathname, "/12025550100");
});

const testNow = new Date("2026-12-05T15:00:00Z");
const contract = {id:"contract-c", plan:"Site", monthly:100, entryAmount:0, renewal:"2026-12-05", status:"ATIVO"};
const linkedClient = {id:"c", name:"Cliente de teste", contracts:[contract]};
const monthly = {...entry, contractId:contract.id, revenueKind:"monthly"};

test("baixa a própria cobrança, exclui lembretes e não altera o contrato nem duplica receita", () => {
  const state = {clients:[linkedClient], transactions:[monthly,{...entry,id:"outra",status:"Cancelado"}]};
  assert.equal(reminderCandidates(state.transactions,"empresa",testNow).length,1);
  const result = markCollectionReceived(state,monthly,"financeiro",testNow);
  const received = result.transactions[0];
  assert.deepEqual(received,{...monthly,status:"Recebido",receivedDate:"2026-12-05",receivedAt:testNow.toISOString(),receivedBy:"financeiro"});
  assert.equal(result.clients,state.clients);
  assert.equal(result.transactions.length,state.transactions.length);
  assert.equal(result.transactions[1],state.transactions[1]);
  assert.deepEqual(collectionQueue(result.transactions,result.clients,testNow),[]);
  assert.deepEqual(reminderCandidates(result.transactions,"empresa",testNow),[]);
  assert.equal(markCollectionReceived(result,monthly,"outro",testNow),result);
  assert.equal(getConfirmedIncome(result.transactions,"2026-12"),100);
});

test("valida a mesma cobrança e permite baixa antecipada pelo Financeiro", () => {
  const early = {...monthly,date:"2026-12-08"};
  assert.equal(reminderCandidates([early],"empresa",testNow)[0].timing,"threeDays");
  const state = {transactions:[early]};
  for (const stale of [{...early,date:"2026-12-09"},{...early,amount:101},{...early,contractId:"outro"}]) {
    assert.throws(()=>markCollectionReceived(state,stale,"financeiro",testNow),/mudou/);
  }
  assert.throws(()=>markCollectionReceived({transactions:[{...early,status:"Cancelado"}]},early,"financeiro",testNow),/mudou/);
  assert.throws(()=>markCollectionReceived({transactions:[{...early,type:"expense"}]},early,"financeiro",testNow),/mudou/);
  assert.throws(()=>markCollectionReceived({transactions:[early,early]},early,"financeiro",testNow),/mudou/);
  const paid = markCollectionReceived(state,early,"financeiro",testNow);
  assert.deepEqual(reminderCandidates(paid.transactions,"empresa",testNow),[]);
});

test("sincronização, revisão, renovação e remoção não reabrem nem apagam a mensalidade recebida", () => {
  const first = reconcileApprovedBilling({approvedClients:[],transactions:[]},[linkedClient],testNow);
  const issued = first.transactions[0];
  const paid = markCollectionReceived(first,issued,"financeiro",testNow);
  const [receipt] = paid.transactions;
  const sync = syncClientRenewalStatuses({...paid,clients:[linkedClient]},testNow);
  assert.deepEqual(sync.transactions,[receipt]);
  const sameMonth = {...linkedClient,contracts:[{...contract,monthly:150,renewal:"2026-12-10"}]};
  const revised = reconcileApprovedBilling(paid,[sameMonth],testNow);
  assert.deepEqual(revised.transactions,[receipt]);
  const nextMonth = {...linkedClient,contracts:[{...contract,monthly:150,renewal:"2027-01-05"}]};
  const renewed = reconcileApprovedBilling(revised,[nextMonth],testNow);
  assert.equal(renewed.transactions.length,2);
  assert.equal(renewed.transactions[0],receipt);
  assert.equal(renewed.transactions[1].date,"2027-01-05");
  assert.notEqual(renewed.transactions[1].id,receipt.id);
  assert.deepEqual(reconcileApprovedBilling(renewed,[{...linkedClient,contracts:[{...contract,id:"novo",monthly:0}]}],testNow).transactions,[receipt]);
  assert.deepEqual(reconcileApprovedBilling(renewed,[],testNow).transactions,[receipt]);
});

test("recebimento depois do mês de vencimento entra no caixa do mês da baixa", () => {
  const old = {...monthly,date:"2026-11-30"};
  const { transactions } = markCollectionReceived({transactions:[old]},old,"financeiro",testNow);
  assert.equal(transactions[0].date,old.date);
  assert.equal(getConfirmedIncome(transactions,"2026-11"),0);
  assert.equal(getConfirmedIncome(transactions,"2026-12"),100);
});

test("baixa antecipada com data real entra em dezembro sem somar a receita duas vezes", () => {
  const now = new Date(2026,11,6,10);
  const clients = [{id:"c",name:"Cliente fictício"}];
  const first = {...monthly,status:"ATIVO",date:"2027-01-05",amount:60};
  const second = {...first,id:"b",contractId:"second",amount:30};
  const state = { clients,transactions:[first,second] };
  const once = markCollectionReceived(state,first,"operador",now,"2026-12-05");
  const twice = markCollectionReceived(once,second,"operador",now,"2026-12-05");
  assert.equal(getRevenueTotal(state.transactions),90);
  assert.equal(getRevenueTotal(twice.transactions),90);
  assert.equal(getConfirmedIncome(twice.transactions,"2026-12"),90);
  assert.equal(getConfirmedIncome(twice.transactions,"2027-01"),0);
  assert.deepEqual(getMonthlyCashReport(twice.transactions,clients,"2026-12").groups.map(group=>[group.name,group.total]),[["Cliente fictício",90]]);
  assert.deepEqual(twice.transactions.map(row=>[row.date,row.receivedDate]),[["2027-01-05","2026-12-05"],["2027-01-05","2026-12-05"]]);
  assert.equal(twice.transactions[0].receivedAt,now.toISOString());
  assert.equal(markCollectionReceived(twice,first,"operador",now,"2026-12-05"),twice);
  assert.throws(()=>markCollectionReceived(state,first,"operador",now,"2026-12-07"),/data de recebimento válida/);
  assert.throws(()=>markCollectionReceived(state,first,"operador",now,"2026-11-31"),/data de recebimento válida/);
});
