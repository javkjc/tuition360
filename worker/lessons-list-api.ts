import { buildLessonRows } from "../app/data/selectors";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { encodeCursor, InvalidCursorError, parsePagination } from "./pagination";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type LessonsListAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

/**
 * GET /api/lessons/list — paginated, server-searched lessons list backing
 * LessonsView's table. Same split as students-list-api.ts's
 * handleStudentsList: GET /api/lessons stays a full-snapshot resource read
 * (its whole-resource revision counter backs the lesson-delivery mutation
 * endpoint's optimistic-concurrency checks), while this is a separate,
 * additive, read-only endpoint for the scrolling table view. Lessons is the
 * highest-growth remaining resource (one row per lesson per enrolment, every
 * week, forever), so this is the most consequential of the three.
 */
export async function handleLessonsList(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: LessonsListAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "lessons.read", authorizationOptions);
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
  const statusParam = url.searchParams.get("status");
  const status = statusParam === "completed" || statusParam === "current" || statusParam === "upcoming" ? statusParam : null;

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const page = await repository.listLessonsPage({ cursor: pagination.cursor, limit: pagination.limit, q: pagination.q, status });
    const rowsById = new Map(buildLessonRows(page.database).map((row) => [row.session.id, row]));
    const items = page.lessonIds.flatMap((id) => {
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
      event: "tuition360.lessons_list.failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "lessons_list_failed" }, { status: 500 });
  }
}
