export const WHATSAPP_TEMPLATE_LIMIT = 1200;
export const WHATSAPP_FIELDS = Object.freeze(["cliente", "descricao", "valor", "data_vencimento"]);
export const DEFAULT_WHATSAPP_TEMPLATE = [
  "Olá, {{cliente}}! Tudo bem?",
  "Passando para lembrar do pagamento referente a {{descricao}}, no valor de {{valor}}, com vencimento em {{data_vencimento}}.",
  "Se já realizou o pagamento, por favor, envie o comprovante por aqui para que possamos confirmar. Obrigado!",
].join("\n\n");

export const EXAMPLE_WHATSAPP_CHARGE = Object.freeze({
  clientName: "Cliente Exemplo", description: "Mensalidade do serviço",
  amount: 120, date: "2026-12-10",
});

export function validateWhatsAppTemplate(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > WHATSAPP_TEMPLATE_LIMIT) {
    throw new Error("Escreva uma mensagem de até " + WHATSAPP_TEMPLATE_LIMIT + " caracteres.");
  }
  for (const [, field] of text.matchAll(/\{\{([^{}]*)\}\}/g)) {
    if (!WHATSAPP_FIELDS.includes(field.trim())) throw new Error("Campo desconhecido: {{" + field + "}}.");
  }
  return text;
}

export function renderWhatsAppMessage(template, charge) {
  const text = validateWhatsAppTemplate(template);
  const values = {
    cliente: charge.clientName || "cliente",
    descricao: charge.description || "sua mensalidade",
    valor: Number(charge.amount).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
    data_vencimento: charge.date.split("-").reverse().join("/"),
  };
  return text.replace(/\{\{([^{}]*)\}\}/g, (_, field) => values[field.trim()]);
}
