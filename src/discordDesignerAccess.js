import { getCompanyBusinessAccess } from "./membership.js";

export function canManageDiscordDesigner(membership, email) {
  return email?.toLowerCase() === "deivsoares@nexoapp-b090f.firebaseapp.com"
    && !!membership?.companyId && getCompanyBusinessAccess(membership).admin;
}

export function previewWaitMs(request, now = Date.now()) {
  if (!["queued", "sending"].includes(request?.status)) return 0;
  const timestamp = request.requestedAt?.toMillis?.();
  return Number.isFinite(timestamp) ? Math.max(0, 120000 - (now - timestamp)) : 120000;
}
