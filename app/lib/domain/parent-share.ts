import type { ReportShare } from "./types";

export function isActiveParentShare(share: ReportShare, now = new Date().toISOString()): boolean {
  return (share.status === "sent" || share.status === "viewed")
    && (share.expiresAt === null || share.expiresAt > now);
}

/**
 * The share's real live state for display purposes — a "sent"/"viewed" share
 * whose `expiresAt` has already passed is expired right now even before any
 * write updates the stored `status` column to say so (nothing re-derives
 * `status` on read elsewhere in this app). Staff-facing share history/status
 * displays should use this instead of the raw `status` field so a share
 * doesn't read as "Sent"/"Viewed" (implying it's still live) after it has
 * actually expired. Never changes the stored record — this is presentation
 * only, same security semantics as before (`isActiveParentShare` is still
 * the authority for whether a share can be used).
 */
export function effectiveParentShareStatus(share: ReportShare, now = new Date().toISOString()): ReportShare["status"] {
  const lazilyExpired = (share.status === "sent" || share.status === "viewed")
    && share.expiresAt !== null && share.expiresAt <= now;
  return lazilyExpired ? "expired" : share.status;
}

/** The most recently created share for a given report version, if any. */
export function latestShareForReport(
  shares: readonly ReportShare[],
  reportVersionId: string,
): ReportShare | null {
  return shares
    .filter((share) => share.reportVersionId === reportVersionId)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0] ?? null;
}

/** Every newly created or resent share gets a mandatory expiry this many days out. */
export const REPORT_SHARE_TTL_DAYS = 30;

/** ISO timestamp `REPORT_SHARE_TTL_DAYS` days after `from` (an ISO timestamp). */
export function defaultShareExpiresAt(from: string): string {
  const date = new Date(from);
  date.setUTCDate(date.getUTCDate() + REPORT_SHARE_TTL_DAYS);
  return date.toISOString();
}
