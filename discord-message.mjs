export const DEFAULT_DISCORD_TEMPLATE = Object.freeze({
  format: "text",
  title: "Lembrete de vencimento",
  text: "Olá! Aqui é a DvS Web. Sua mensalidade vence {{quando_vence}} ({{data_vencimento}}). Se já realizou o pagamento, por favor, envie o comprovante para a equipe confirmar. Obrigado!",
  color: "#5865F2",
  footer: "",
});

function normalizeMediaUrl(value, label) {
  if (value === undefined || value === "") return "";
  const error = () => new Error(label + ": use uma URL pública e direta que comece com https://.");
  if (typeof value !== "string") throw error();
  const input = value.trim();
  if (!input) return "";
  if (input.length > 2048 || !/^https:\/\/[^\s\\]+$/.test(input)) throw error();
  let url;
  try { url = new URL(input); } catch { throw error(); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port
    || !/^[a-z0-9][a-z0-9.-]*\.[a-z][a-z0-9-]*$/.test(host)
    || /\.(localhost|local|internal|test|invalid|onion|home|lan|arpa)$/.test(host)
    || url.href.length > 2048) throw error();
  return url.href;
}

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
  const thumbnailUrl = normalizeMediaUrl(value.thumbnailUrl, "Thumbnail");
  const imageUrl = normalizeMediaUrl(value.imageUrl, "Imagem / banner");
  return { format, title, text, color, footer, ...(thumbnailUrl ? { thumbnailUrl } : {}), ...(imageUrl ? { imageUrl } : {}) };
}

export const exampleReminder = Object.freeze({ dueDate: "2030-01-15", timing: "today" });

export function makeDiscordMessage(template, reminder, preview = false) {
  const value = normalizeDiscordTemplate(template);
  const date = reminder.dueDate.split("-").reverse().join("/");
  const replace = input => input.replace(/\{\{(data_vencimento|quando_vence)\}\}/g,
    (_, key) => key === "data_vencimento" ? date : ({ today:"hoje", oneDay:"amanhã", threeDays:"em três dias", manual:"na data indicada" })[reminder.timing] ?? "na data indicada");
  const tag = "[TESTE] Prévia do Ascend. Dados fictícios.";
  if (value.format === "text") return { content: (preview ? tag + "\n\n" : "") + replace(value.text) };
  const embed = { title: replace(value.title), description: replace(value.text), color: Number.parseInt(value.color.slice(1), 16) };
  if (value.footer) embed.footer = { text: replace(value.footer) };
  if (value.thumbnailUrl) embed.thumbnail = { url: value.thumbnailUrl };
  if (value.imageUrl) embed.image = { url: value.imageUrl };
  return { ...(preview ? { content: tag } : {}), embeds: [embed] };
}
