const driveId = /^[A-Za-z0-9_-]{1,200}$/;

export function normalizePaymentProofUrl(value) {
  if (typeof value !== "string") return "";
  const input = value.trim();
  if (!input || input.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(input)) return "";
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.host !== "drive.google.com" || url.username || url.password) return "";
    const match = url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]+)(?:\/(?:view|edit|preview))?\/?$/);
    const id = match?.[1] || (url.pathname === "/open" ? url.searchParams.get("id") : "");
    if (!id || !driveId.test(id)) return "";
    const proof = new URL("https://drive.google.com/file/d/" + id + "/view");
    const resourceKey = url.searchParams.get("resourcekey");
    if (resourceKey) {
      if (!driveId.test(resourceKey)) return "";
      proof.searchParams.set("resourcekey", resourceKey);
    }
    return proof.href;
  } catch {
    return "";
  }
}

export function setPaymentProof(entry, value) {
  if (value === undefined) return;
  if (typeof value === "string" && !value.trim()) {
    delete entry.paymentProofUrl;
    return;
  }
  const normalized = normalizePaymentProofUrl(value);
  if (!normalized) throw new Error("Cole um link HTTPS de um arquivo do Google Drive.");
  entry.paymentProofUrl = normalized;
}
