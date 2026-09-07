import type { ReportShare } from "./types";

export function isActiveParentShare(share: ReportShare, now = new Date().toISOString()): boolean {
  return (share.status === "sent" || share.status === "viewed")
    && (share.expiresAt === null || share.expiresAt > now);
}

/** Every newly created or resent share gets a mandatory expiry this many days out. */
export const REPORT_SHARE_TTL_DAYS = 30;

/** ISO timestamp `REPORT_SHARE_TTL_DAYS` days after `from` (an ISO timestamp). */
export function defaultShareExpiresAt(from: string): string {
  const date = new Date(from);
  date.setUTCDate(date.getUTCDate() + REPORT_SHARE_TTL_DAYS);
  return date.toISOString();
}
