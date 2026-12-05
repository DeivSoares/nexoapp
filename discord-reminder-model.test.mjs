import test from "node:test";
import assert from "node:assert/strict";
import { reminderCandidates, reminderForContact } from "./discord-reminder-model.mjs";
const now = new Date("2026-12-05T12:00:00Z");
const bill = { id: "m1", clientId: "client-1", date: "2026-12-08", type: "income", revenueKind: "monthly", status: "PRAZO 3 DIAS", amount: 120 };
test("only approved-ledger candidates on the configured São Paulo dates, starting at 9", () => {
  assert.equal(reminderCandidates([bill], "alpha", new Date("2026-12-05T11:59:59Z")).length, 0);
  const results = reminderCandidates([bill, bill, {...bill,id:"m2",date:"2026-12-05",status:"ATIVO"},
    {...bill,id:"m3",status:"Pago"}, {...bill,id:"m4",status:"Recebido"}, {...bill,id:"m5",status:"Cancelado"},
    {...bill,id:"m6",date:"2026-12-09"}, {...bill,id:"m7",revenueKind:"fixed"}], "alpha", now);
  assert.deepEqual(results.map(x => x.timing), ["threeDays","today"]);
  assert.notEqual(results[0].key, reminderCandidates([bill], "other", now)[0].key);
  assert.notEqual(results[0].key, reminderCandidates([{ ...bill, status: "ATIVO" }], "alpha", new Date("2026-12-08T12:00:00Z"))[0].key);
});
test("no notice without recorded consent; projection contains no ledger fields", () => {
  const job = reminderCandidates([bill], "alpha", now)[0];
  assert.equal(reminderForContact(job, null), null);
  assert.equal(reminderForContact(job, { enabled:false, discordUserId:"123456789012345678" }), null);
  assert.equal(reminderForContact(job, { enabled:true, discordUserId:123456789012345678 }), null);
  const payload=reminderForContact(job, { enabled:true, discordUserId:"123456789012345678" });
  assert.deepEqual(Object.keys(payload).sort(), ["discordUserId","dueDate","key","timing"]);
});
