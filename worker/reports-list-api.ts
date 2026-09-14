import { buildReportRows } from "../app/data/selectors";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { encodeCursor, InvalidCursorError, parsePagination } from "./pagination";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type ReportsListAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

/**
 * GET /api/reports/list — paginated, server-searched reports list backing
 * ReportsIndexView's table. Same split as students-list-api.ts's
 * handleStudentsList: GET /api/reports stays a full-snapshot resource read
 * (its whole-resource revision counter backs report mutation/share flows),
 * while this is a separate, additive, read-only endpoint for the scrolling
 * table view.
 */
export async function handleReportsList(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: ReportsListAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "reports.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const url = new URL(request.url);
  let pagination;
  try {
    pagination = parsePagination(url);
  } catch (error: unknown) {
    if (error instanceof InvalidCursorError) return Response.json({ error: "invalid_cursor" }, { status: 400 });
    throw error;
  }
  const displayType = url.searchParams.get("displayType");

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const page = await repository.listReportsPage({ cursor: pagination.cursor, limit: pagination.limit, q: pagination.q, displayType });
    const rowsById = new Map(buildReportRows(page.database).map((row) => [row.report.id, row]));
    const items = page.reportIds.flatMap((id) => {
      const row = rowsById.get(id);
      return row ? [row] : [];
    });
    return Response.json({
      items,
      nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
      pageSize: pagination.limit,
      total: page.total,
    });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.reports_list.failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "reports_list_failed" }, { status: 500 });
  }
}
