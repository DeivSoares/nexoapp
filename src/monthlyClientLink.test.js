import test from "node:test";
import assert from "node:assert/strict";
import { canLinkMonthlyClient, linkMonthlyClient } from "./monthlyClientLink.js";
import { getMonthlyCashReport } from "./monthlyCashReport.js";
import { reminderCandidates } from "../discord-reminder-model.mjs";

const entry={id:"a",description:"Mensalidade avulsa",type:"income",category:"Mensalidade",amount:80,date:"2026-12-06",status:"Recebido",receivedDate:"2026-12-07"};
const clients=[{id:"c1",name:"Cliente Um"},{id:"c2",name:"Cliente Dois"}];
const make=()=>({clients,transactions:[entry]});

test("atribui mensalidade ao cliente no relatório sem mudar lançamento nem criar cobrança",()=>{
 const state=make();
 const result=linkMonthlyClient(state,entry,"c1");
 assert.equal(result.clients,clients);
 assert.deepEqual(result.transactions,[{...entry,reportClientId:"c1"}]);
 assert.deepEqual(state.transactions,[entry]);
 assert.deepEqual(getMonthlyCashReport(result.transactions,clients,"2026-12").groups.map(group=>[group.name,group.total]),[["Cliente Um",80]]);
 const open={...entry,receivedDate:"",status:"Pendente"};
 const updated=linkMonthlyClient({clients,transactions:[open]},open,"c1");
 assert.deepEqual(reminderCandidates(updated.transactions,"dvsweb",new Date("2026-12-06T21:00:00Z")),[]);
 assert.equal(getMonthlyCashReport(updated.transactions,clients,"2026-12").total,0);
});
test("permite corrigir vínculo manual e recusa mudanças antigas ou em linha de contrato",()=>{
 const first=linkMonthlyClient(make(),entry,"c1");
 const [linked]=first.transactions;
 assert.equal(linkMonthlyClient(first,linked,"c1"),first);
 assert.equal(linkMonthlyClient(first,linked,"c2").transactions[0].reportClientId,"c2");
 assert.throws(()=>linkMonthlyClient(first,entry,"c2"),/mudou/);
 assert.throws(()=>linkMonthlyClient(make(),entry,"unknown"),/cadastrado/);
 assert.throws(()=>linkMonthlyClient({clients,transactions:[{...entry,clientId:"c1"}]},entry,"c2"),/não pode mais/);
 assert.equal(canLinkMonthlyClient({...entry,type:"expense"}),false);
 assert.equal(canLinkMonthlyClient({...entry,category:"Projeto"}),false);
});
