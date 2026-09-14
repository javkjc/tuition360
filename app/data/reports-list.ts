import ky from "ky";
import type { buildReportRows } from "./selectors";

export type ReportListRow = ReturnType<typeof buildReportRows>[number];

export type ReportsListResponse = Readonly<{
  readonly items: readonly ReportListRow[];
  readonly nextCursor: string | null;
  readonly pageSize: number;
  readonly total: number;
}>;

export type ReportsListQuery = Readonly<{
  readonly cursor?: string | null;
  readonly limit?: number;
  readonly q?: string;
  readonly displayType?: string;
}>;

/** Fetches one page of GET /api/reports/list — see reports-list-api.ts for the server side. */
export async function fetchReportsList(query: ReportsListQuery): Promise<ReportsListResponse> {
  const searchParams: Record<string, string> = {};
  if (query.cursor) searchParams.cursor = query.cursor;
  if (query.limit) searchParams.limit = String(query.limit);
  if (query.q) searchParams.q = query.q;
  if (query.displayType) searchParams.displayType = query.displayType;
  return ky.get("/api/reports/list", { searchParams }).json<ReportsListResponse>();
}
