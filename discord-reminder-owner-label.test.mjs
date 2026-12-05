import test from "node:test";
import assert from "node:assert/strict";
import { labelForReminder, reminderForContact } from "./discord-reminder-model.mjs";

test("projeção do relatório usa só o nome aprovado, sem contato ou valor", () => {
  const list=[{id:"c1",name:" Cliente fictício ",company:"Outra etiqueta",email:"a@example.com",monthly:200},
    {id:"c2",name:" ",company:"Empresa de teste"}];
  assert.equal(labelForReminder(list,"c1"),"Cliente fictício");
  assert.equal(labelForReminder(list,"c2"),"Empresa de teste");
  assert.equal(labelForReminder(list,"diferente"),"");
  assert.equal(labelForReminder(undefined,"c1"),"");
  const item=reminderForContact({key:"a",dueDate:"2026-12-06",timing:"today",contactId:"c1"},
    {enabled:true,discordUserId:"223456789012345678"});
  assert.equal(item.clientLabel,undefined);
  assert.equal(item.contactId,undefined);
});
