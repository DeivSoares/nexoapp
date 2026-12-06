import test from "node:test";
import assert from "node:assert/strict";
import { normalizePaymentProofUrl, setPaymentProof } from "./paymentProof.js";
import { markCollectionReceived } from "./collectionQueue.js";

const drive = "https://drive.google.com/file/d/Signed_Test-01/view";

test("normaliza links de arquivo do Drive e preserva apenas a chave de recurso", () => {
  assert.equal(normalizePaymentProofUrl(drive + "?usp=sharing&authuser=foo&resourcekey=0-example"), drive + "?resourcekey=0-example");
  assert.equal(normalizePaymentProofUrl(" https://drive.google.com/open?id=Signed_Test-01 "), drive);
  for (const rejected of [
    "http://drive.google.com/file/d/Signed_Test-01/view",
    "javascript:alert(1)",
    "https://drive.google.com.example.org/file/d/Signed_Test-01/view",
    "https://drive.google.com@other.org/file/d/Signed_Test-01/view",
    "https://somebody@drive.google.com/file/d/Signed_Test-01/view",
    "https://drive.google.com/drive/folders/Signed_Test-01",
    "https://drive.google.com/file/d/%2Fa/view",
    drive + "?resourcekey=%2Fexample",
  ]) assert.equal(normalizePaymentProofUrl(rejected), "", rejected);
});

test("comprovante é opcional, removível, e um endereço inválido não sobrescreve o atual", () => {
  const entry = { paymentProofUrl: drive };
  setPaymentProof(entry, undefined);
  assert.throws(() => setPaymentProof(entry, "https://not-drive.example/foo"), /Google Drive/);
  assert.equal(entry.paymentProofUrl, drive);
  setPaymentProof(entry, " ");
  assert.equal(Object.hasOwn(entry, "paymentProofUrl"), false);
});

test("a baixa salva o comprovante apenas na cobrança identificada", () => {
  const pending = { id: "first", clientId: "user", contractId: "a", type: "income", date: "2026-12-05", revenueKind: "monthly", status: "Ativo", amount: 50 };
  const other = { ...pending, id: "second", contractId: "b" };
  const data = { transactions: [pending, other] };
  const now = new Date(2026, 11, 6, 15);
  const updated = markCollectionReceived(data, pending, "admin", now, "2026-12-05", drive);
  assert.equal(updated.transactions[0].paymentProofUrl, drive);
  assert.equal(updated.transactions[1], other);
  assert.equal(Object.hasOwn(pending, "paymentProofUrl"), false);
  assert.equal(markCollectionReceived(updated, pending, "admin", now, "2026-12-05", ""), updated);
});
