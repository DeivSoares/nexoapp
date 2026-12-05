import test from "node:test";
import assert from "node:assert/strict";
import { financeWhatsAppUrl } from "./collectionQueue.js";
import { DEFAULT_WHATSAPP_TEMPLATE, EXAMPLE_WHATSAPP_CHARGE, WHATSAPP_TEMPLATE_LIMIT, renderWhatsAppMessage, validateWhatsAppTemplate } from "./whatsAppMessage.js";

const charge = { clientId: "client-1", date: "2026-12-08", description: "Serviço & suporte", amount: 80, type: "income", status: "Prazo 3 dias" };
const client = { id: "client-1", name: "João #1", whatsapp: "(11) 99999-0000" };

test("o atalho usa o modelo salvo e os dados do lançamento correto", () => {
  const template = "Olá {{cliente}}!\n{{descricao}} • {{valor}} • {{data_vencimento}}";
  const url = new URL(financeWhatsAppUrl(charge, client, template));
  assert.equal(url.origin, "https://wa.me");
  assert.equal(url.pathname, "/5511999990000");
  assert.equal(url.searchParams.get("text"), "Olá João #1!\nServiço & suporte • R$\u00a080,00 • 08/12/2026");
  assert.equal(url.hash, "");
  assert.deepEqual([...url.searchParams.keys()], ["text"]);
});

test("não abre WhatsApp sem número válido, modelo salvo, vínculo ou cobrança em aberto", () => {
  for (const status of ["Recebido", "Pago", "Cancelado"]) {
    assert.equal(financeWhatsAppUrl({ ...charge, status }, client, "Mensagem"), null);
  }
  assert.equal(financeWhatsAppUrl({ ...charge, type: "expense" }, client, "Mensagem"), null);
  assert.equal(financeWhatsAppUrl(charge, { ...client, id: "outro" }, "Mensagem"), null);
  assert.equal(financeWhatsAppUrl(charge, { ...client, whatsapp: "" }, "Mensagem"), null);
  assert.equal(financeWhatsAppUrl(charge, { ...client, whatsapp: "5511" }, "Mensagem"), null);
  assert.equal(financeWhatsAppUrl(charge, client, undefined), null);
  assert.ok(financeWhatsAppUrl({ ...charge, status: "Expirado" }, client, "Mensagem"));
});

test("a prévia usa o mesmo renderizador e o texto padrão pede comprovante", () => {
  assert.match(renderWhatsAppMessage(DEFAULT_WHATSAPP_TEMPLATE, EXAMPLE_WHATSAPP_CHARGE), /Cliente Exemplo[\s\S]*10\/12\/2026[\s\S]*comprovante/);
  assert.equal(validateWhatsAppTemplate("  Texto sem campos  "), "Texto sem campos");
  assert.throws(() => validateWhatsAppTemplate(" "), /Escreva/);
  assert.throws(() => validateWhatsAppTemplate("x".repeat(WHATSAPP_TEMPLATE_LIMIT + 1)), /Escreva/);
  assert.throws(() => validateWhatsAppTemplate("Olá {{nome_invalido}}"), /Campo desconhecido/);
});
