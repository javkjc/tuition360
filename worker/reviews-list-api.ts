import { buildReviewRows } from "../app/data/selectors";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { encodeCursor, InvalidCursorError, parsePagination } from "./pagination";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type ReviewsListAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

/**
 * GET /api/reviews/list — paginated, server-searched reviews list backing
 * ReviewsIndexView's table. Same split as students-list-api.ts's
 * handleStudentsList: GET /api/reviews stays a full-snapshot resource read
 * (its whole-resource revision counter backs the review mutation endpoints'
 * optimistic-concurrency checks), while this is a separate, additive,
 * read-only endpoint for the one view that renders a scrolling table.
 */
export async function handleReviewsList(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: ReviewsListAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "reviews.read", authorizationOptions);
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
  const kindParam = url.searchParams.get("kind");
  const kind = kindParam === "mid_review" || kindParam === "final_review" ? kindParam : null;

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const page = await repository.listReviewsPage({ cursor: pagination.cursor, limit: pagination.limit, q: pagination.q, kind });
    const rowsById = new Map(buildReviewRows(page.database).map((row) => [row.review.id, row]));
    const items = page.reviewIds.flatMap((id) => {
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
      event: "tuition360.reviews_list.failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "reviews_list_failed" }, { status: 500 });
  }
}
