import test from "node:test";
import assert from "node:assert/strict";
import { billingSnapshot, getBillingChanges, reconcileApprovedBilling } from "./billingReview.js";

const now = new Date(2026, 11, 3);
const original = { id: "c1", name: "Cliente", email: "private@example.test", contracts: [
  { id: "contract-1", plan: "Site", monthly: 100, entryAmount: 50, status: "ATIVO", renewal: "2026-12-20" },
] };
const empty = { approvedClients: [], transactions: [], approvedRevision: 0 };

test("billing review projects only necessary details and detects changes before approval", () => {
  const before = billingSnapshot([original]);
  assert.equal("email" in before[0], false);
  assert.deepEqual(getBillingChanges(before, billingSnapshot([{ ...original, email: "new@example.test" }])), []);
  const next = billingSnapshot([{ ...original, contracts: [{ ...original.contracts[0], monthly: 200 }] }]);
  assert.equal(getBillingChanges(before, next)[0].after.contracts[0].monthly, 200);
  assert.deepEqual(empty.transactions, []);
});

test("approval creates and updates linked charges without duplicating manual or existing entries", () => {
  const manual = { id: "manual", type: "expense", amount: 10 };
  const first = reconcileApprovedBilling({ ...empty, transactions: [manual] }, [original], now);
  assert.equal(first.transactions.length, 3);
  const next = reconcileApprovedBilling(first, [{ ...original, contracts: [{ ...original.contracts[0], monthly: 200 }] }], now);
  assert.equal(next.transactions.length, 3);
  assert.ok(next.transactions.includes(manual));
  assert.equal(next.transactions.find((entry) => entry.revenueKind === "monthly").amount, 200);
  assert.deepEqual(reconcileApprovedBilling(next, [original].map((c) => ({ ...c, contracts: [{ ...c.contracts[0], monthly: 200 }] })), now), next);
});

test("approval of a removal keeps received fixed income and drops the recurring charge", () => {
  const first = reconcileApprovedBilling(empty, [original], now);
  const removed = reconcileApprovedBilling(first, [], now);
  assert.equal(removed.transactions.length, 1);
  assert.equal(removed.transactions[0].amount, 50);
  assert.equal(removed.transactions[0].clientId, undefined);
});

test("invalid billing IDs and amounts fail closed", () => {
  assert.throws(() => billingSnapshot([original, original]));
  assert.throws(() => billingSnapshot([{ ...original, contracts: [{ ...original.contracts[0], monthly: -1 }] }]));
});
