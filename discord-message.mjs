export const DEFAULT_DISCORD_TEMPLATE = Object.freeze({
  format: "text",
  title: "Lembrete de vencimento",
  text: "Olá! Aqui é a DvS Web. Sua mensalidade vence {{quando_vence}} ({{data_vencimento}}). Se já realizou o pagamento, por favor, envie o comprovante para a equipe confirmar. Obrigado!",
  color: "#5865F2",
  footer: "",
});

export function normalizeDiscordTemplate(value) {
  if (!value || !["text", "embed"].includes(value.format)
    || !["title", "text", "color", "footer"].every(key => typeof value[key] === "string")) {
    throw new Error("Formato de mensagem inválido.");
  }
  const { format } = value;
  const title = value.title.trim();
  const text = value.text.trim();
  const color = value.color.trim().toUpperCase();
  const footer = value.footer.trim();
  if (!text || text.length > 1700) throw new Error("O texto deve ter entre 1 e 1700 caracteres.");
  if ((format === "embed" && !title) || title.length > 120) throw new Error("O título da embed deve ter entre 1 e 120 caracteres.");
  if (!/^#[0-9A-F]{6}$/.test(color) || footer.length > 120) throw new Error("Confira a cor e o rodapé da embed.");
  return { format, title, text, color, footer };
}

export const exampleReminder = Object.freeze({ dueDate: "2030-01-15", timing: "today" });

export function makeDiscordMessage(template, reminder, preview = false) {
  const value = normalizeDiscordTemplate(template);
  const date = reminder.dueDate.split("-").reverse().join("/");
  const replace = input => input.replace(/\{\{(data_vencimento|quando_vence)\}\}/g,
    (_, key) => key === "data_vencimento" ? date : reminder.timing === "today" ? "hoje" : "em três dias");
  const tag = "[TESTE] Prévia do Ascend. Dados fictícios.";
  if (value.format === "text") return { content: (preview ? tag + "\n\n" : "") + replace(value.text) };
  const embed = { title: replace(value.title), description: replace(value.text), color: Number.parseInt(value.color.slice(1), 16) };
  if (value.footer) embed.footer = { text: replace(value.footer) };
  return { ...(preview ? { content: tag } : {}), embeds: [embed] };
}
