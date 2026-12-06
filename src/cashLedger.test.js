import test from "node:test";
import assert from "node:assert/strict";
import {withClientContracts, syncClientRevenue, getClientContracts} from "./data.js";
import {cashMovementDate,isCashMovement,renewalChargeFor,renewAndRecordCash,saveCashMovement} from "./cashLedger.js";
import {getMonthlyCashReport} from "./monthlyCashReport.js";
import {reminderCandidates} from "../discord-reminder-model.mjs";

const now=new Date(2026,11,6,10);
const contract={id:"ct",plan:"Hospedagem",monthly:60,entryAmount:0,renewal:"2026-12-05",status:"EXPIRADO"};
const client=withClientContracts({id:"c",name:"Cliente fictício"},[contract]);
const make=()=>({clients:[client],transactions:syncClientRevenue([],client,now)});

test("renovação arquiva a mensalidade anterior no caixa e gera só a próxima cobrança em aberto",()=>{
 const data=make();
 const charge=renewalChargeFor(data,client,"ct");
 const next=renewAndRecordCash(data,client.id,"ct",charge,"admin","2026-12-05",now);
 assert.equal(getClientContracts(next.clients[0])[0].renewal,"2027-01-05");
 assert.equal(next.transactions.length,2);
 const [paid,open]=next.transactions;
 assert.equal(paid.id,charge.id);
 assert.equal(paid.date,"2026-12-05");
 assert.equal(paid.receivedDate,"2026-12-05");
 assert.equal(paid.status,"Recebido");
 assert.equal(open.date,"2027-01-05");
 assert.deepEqual(next.transactions.filter(isCashMovement),[paid]);
 assert.equal(getMonthlyCashReport(next.transactions,next.clients,"2026-12").total,60);
 assert.throws(()=>renewAndRecordCash(next,client.id,"ct",charge,"admin","2026-12-05",now),/cobrança original/);
});

test("renovar um lançamento já recebido não cria outro pagamento e preserva a data real",()=>{
 const data=make();
 data.transactions[0]={...data.transactions[0],status:"Recebido",receivedDate:"2026-12-04",paymentProofUrl:"https://drive.google.com/file/d/already_Paid/view"};
 const next=renewAndRecordCash(data,client.id,"ct",data.transactions[0],"admin","2026-12-05",now);
 assert.deepEqual(next.transactions.filter(isCashMovement),[data.transactions[0]]);
});

test("caixa filtra pendências e edita entrada e gasto reais sem mudar o vencimento vinculado",()=>{
 const data=make();
 const charge=data.transactions[0];
 assert.equal(isCashMovement(charge),false);
 const next=renewAndRecordCash(data,client.id,"ct",charge,"admin","2026-12-05",now);
 const paid=next.transactions[0];
 const changed=saveCashMovement(next,paid,{type:"expense",category:"Outros",description:paid.description,amount:65,date:"2026-12-04"},now);
 const edited=changed.transactions[0];
 assert.equal(edited.type,"income");
 assert.equal(edited.clientId,client.id);
 assert.equal(edited.date,paid.date);
 assert.equal(cashMovementDate(edited),"2026-12-04");
 assert.equal(getMonthlyCashReport(changed.transactions,changed.clients,"2026-12").total,65);
 const withExpense=saveCashMovement(changed,null,{type:"expense",category:"Outros",description:"Despesa fictícia",amount:"25",date:"2026-12-05"},now);
 assert.equal(withExpense.transactions.at(-1).status,"Pago");
 assert.equal(withExpense.transactions.filter(isCashMovement).length,2);
 assert.equal(isCashMovement({type:"expense",status:"Pendente"}),false);
 const manual=saveCashMovement(withExpense,null,{type:"income",category:"Mensalidade",description:"Mensalidade avulsa",amount:"20",date:"2026-12-05",reportClientId:client.id},now);
 assert.equal(manual.transactions.at(-1).reportClientId,client.id);
 assert.equal(getMonthlyCashReport(manual.transactions,manual.clients,"2026-12").total,85);
 assert.deepEqual(reminderCandidates([manual.transactions.at(-1)],"dvsweb",new Date("2026-12-06T13:00:00Z")),[]);
 assert.throws(()=>saveCashMovement(data,null,{date:"2026-12-07"},now),/data/);
});

test("comprovante fica na receita do ciclo efetivamente recebido e pode ser removido na edição", () => {
 const data=make();
 const charge=renewalChargeFor(data,client,"ct");
 const proof="https://drive.google.com/file/d/receipt_Test/view";
 const paidData=renewAndRecordCash(data,client.id,"ct",charge,"admin","2026-12-05",now,proof);
 const [paid,open]=paidData.transactions;
 assert.equal(paid.paymentProofUrl,proof);
 assert.equal(Object.hasOwn(open,"paymentProofUrl"),false);
 const fields={type:"income",category:paid.category,description:paid.description,amount:paid.amount,date:"2026-12-05"};
 const retained=saveCashMovement(paidData,paid,fields,now);
 assert.equal(retained.transactions[0].paymentProofUrl,proof);
 const removed=saveCashMovement(retained,paid,{...fields,paymentProofUrl:""},now);
 assert.equal(Object.hasOwn(removed.transactions[0],"paymentProofUrl"),false);
 assert.equal(removed.transactions[0].status,"Recebido");
 assert.equal(getMonthlyCashReport(removed.transactions,removed.clients,"2026-12").total,60);
 assert.throws(()=>saveCashMovement(removed,paid,fields,now),/lançamento mudou/);
});
