import type { ReportShare } from "./types";

export function isActiveParentShare(share: ReportShare, now = new Date().toISOString()): boolean {
  return (share.status === "sent" || share.status === "viewed")
    && (share.expiresAt === null || share.expiresAt > now);
}
