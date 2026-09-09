import { buildStudentRows } from "../app/data/selectors";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { encodeCursor, InvalidCursorError, parsePagination } from "./pagination";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type StudentsListAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

/**
 * GET /api/students/list — paginated, server-searched students list backing
 * StudentsView's table. Deliberately a separate route from GET /api/students
 * (which stays a full-snapshot resource read) rather than a query-param
 * branch on the same route: 1.7 forbids mixed old/new pagination semantics
 * on one endpoint, and GET /api/students has a real reason to stay a full
 * snapshot (the client-side duplicate-name/DOB guard and cross-student
 * views need the complete roster) — so the two must not collapse into one
 * conditionally-shaped response.
 *
 * THE PATTERN (reuse this shape for reviews/reports/lessons, not a fresh
 * design each time): split a resource into (1) a lightweight, always-fully-
 * loaded snapshot/index that anything doing cross-reference lookups or
 * roster-wide correctness checks depends on, kept as-is precisely because
 * something real depends on completeness — and (2) a separate, paginated,
 * server-searched endpoint for the one view that actually renders a scrolling
 * table of rows, which never gets merged into the shared in-memory database.
 * Reach for this split whenever "just paginate the existing full-snapshot
 * read" would silently narrow something that currently assumes completeness
 * (a duplicate check, a dashboard aggregate, a picker/queue that scans every
 * row) — don't paginate in place; add the second endpoint instead.
 */
export async function handleStudentsList(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: StudentsListAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "students.read", authorizationOptions);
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
  const status = statusParam === "active" || statusParam === "awaiting_action" || statusParam === "completed" ? statusParam : null;

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const page = await repository.listStudentsPage({ cursor: pagination.cursor, limit: pagination.limit, q: pagination.q, status });
    const rowsById = new Map(buildStudentRows(page.database).map((row) => [row.student.id, row]));
    const items = page.studentIds.flatMap((id) => {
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
      event: "tuition360.students_list.failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "students_list_failed" }, { status: 500 });
  }
}

/**
 * GET /api/students/exists?name=&dateOfBirth=[&excludeId=] — authoritative
 * duplicate check, additive to (not a replacement for) the best-effort
 * client-side check in edu-track-service.ts. The "Add student" / "Edit
 * student" forms call this before submitting; the mutation/reconciliation
 * path in remote-storage.ts and edu-track-service.ts is untouched by this
 * endpoint's existence.
 */
export async function handleStudentExists(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: StudentsListAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "students.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const url = new URL(request.url);
  const name = url.searchParams.get("name");
  const dateOfBirth = url.searchParams.get("dateOfBirth");
  const excludeId = url.searchParams.get("excludeId");
  if (!name || !dateOfBirth) return Response.json({ error: "invalid_exists_request" }, { status: 400 });

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const exists = await repository.studentNameDobExists(name, dateOfBirth, excludeId);
    return Response.json({ exists });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.students_exists.failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "students_exists_failed" }, { status: 500 });
  }
}
