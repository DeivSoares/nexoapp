import test from "node:test";
import assert from "node:assert/strict";
import { getConfirmedIncome } from "./data.js";
import { getMonthlyCashReport } from "./monthlyCashReport.js";

const row = (id, overrides = {}) => ({ id, type:"income", status:"Recebido", date:"2026-11-28", amount:100, clientId:"a", ...overrides });
const clients = [{id:"a",name:"Pessoa A",company:"Loja A"},{id:"b",name:"Pessoa B"}];

test("regime de caixa usa o mês da baixa, soma por cliente e ignora mensalidades em aberto", () => {
  const entries = [
    row("late",{receivedDate:"2026-12-04"}),
    row("second",{date:"2026-12-08",amount:25}),
    row("fixed",{clientId:"b",date:"2026-12-05",amount:70,status:"Pago"}),
    row("pending",{date:"2026-12-01",status:"ATIVO"}),
    row("cancel",{date:"2026-12-01",status:"CANCELADO"}),
    row("expense",{date:"2026-12-01",type:"expense",status:"Pago"}),
  ];
  const report = getMonthlyCashReport(entries,clients,"2026-12");
  assert.equal(report.count,3);
  assert.equal(report.total,195);
  assert.equal(report.total,getConfirmedIncome(entries,"2026-12"));
  assert.deepEqual(report.groups.map(group=>[group.name,group.total,group.entries.map(e=>e.id)]),[
    ["Pessoa A",125,["second","late"]], ["Pessoa B",70,["fixed"]],
  ]);
  assert.equal(getMonthlyCashReport(entries,clients,"2026-11").total,0);
});

test("recebimentos manuais e de clientes removidos continuam no total sem atribuir a terceiros", () => {
  const report=getMonthlyCashReport([
    row("old",{clientId:"removed",amount:35}),
    row("manual",{clientId:"",description:"Venda avulsa",amount:20}),
  ],clients,"2026-11");
  assert.equal(report.total,55);
  assert.equal(report.count,2);
  assert.equal(report.groups[0].name,"Cliente fora do cadastro");
  assert.equal(report.groups[1].name,"Sem cliente vinculado");
  assert.equal(report.groups[1].entries[0].description,"Venda avulsa");
  assert.deepEqual(getMonthlyCashReport([],clients,"2026-11"),{total:0,count:0,groups:[]});
});
