import test from "node:test";
import assert from "node:assert/strict";
import { reminderCandidates, settledReminderKeys } from "./discord-reminder-model.mjs";
const entry={id:"invoice-1",clientId:"c1",type:"income",revenueKind:"monthly",date:"2026-12-06",status:"Pendente",amount:100};
const tenant="alpha";
const ahead=reminderCandidates([entry],tenant,new Date("2026-12-03T13:00:00Z"))[0].key;
const due=reminderCandidates([entry],tenant,new Date("2026-12-06T13:00:00Z"))[0].key;

test("reconhece quitado somente pela chave exata de cada etapa e empresa",()=>{
  const paid={...entry,status:"Recebido"};
  assert.deepEqual(new Set(settledReminderKeys([paid],tenant,[ahead,due,"unrelated"])),new Set([ahead,due]));
  assert.deepEqual(settledReminderKeys([paid],"other",[ahead,due]),[]);
  for(const invalid of [entry,{...paid,id:"invoice-2"},{...paid,date:"2027-01-06"},{...paid,clientId:"c2"},{...paid,type:"expense"},{...paid,status:"Cancelado"}]) {
    assert.deepEqual(settledReminderKeys([invalid],tenant,[ahead,due]),[]);
  }
  assert.deepEqual(settledReminderKeys([],tenant,[ahead,due]),[]);
  assert.deepEqual(settledReminderKeys([paid,entry],tenant,[ahead,due]),[]);
});