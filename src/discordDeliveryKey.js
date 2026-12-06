// Shared with the bridge: same identity for each cycle, independent of the trigger.
export function discordDeliveryIdentity(companyId, entry) {
  return JSON.stringify([companyId, entry.clientId, entry.id, entry.date, "today"]);
}

export async function discordDeliveryKey(companyId, entry) {
  const bytes = new TextEncoder().encode(discordDeliveryIdentity(companyId, entry));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}

const deliveryLabels = {
  sent: "Enviado",
  "dm-blocked": "DM bloqueada",
  "delivery-unconfirmed": "Envio não confirmado",
};
export const discordDeliveryLabel = state => Object.hasOwn(deliveryLabels, state) ? deliveryLabels[state] : "";
