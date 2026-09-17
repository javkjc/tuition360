import { buildWorkQueue, filterWorkQueue, visibleWorkQueue, type WorkItemCategory } from "../app/data/work-queue";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { encodeCursor, InvalidCursorError, parsePagination } from "./pagination";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type WorkQueueAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

const CATEGORIES: readonly WorkItemCategory[] = [
  "screening", "parent_decision", "lesson_delivery", "reviews", "reports", "curriculum",
];

function isCategory(value: string | null): value is WorkItemCategory {
  return value !== null && (CATEGORIES as readonly string[]).includes(value);
}

/**
 * GET /api/work-queue — the derived, read-only "what needs attention today"
 * projection. Built entirely from existing domain state via `buildWorkQueue`
 * (the same pure derivation functions `getStudentPrimaryAction`/
 * `isActiveParentShare` already used elsewhere) — no persisted queue rows,
 * no fabricated due dates. Reads the full scoped snapshot the same way
 * GET /api/students (etc.) do — a queue that "scans every row" is exactly
 * the case students-list-api.ts's own docstring says must stay a full-
 * snapshot read rather than a paginated table scan, so the split here
 * paginates the *derived* item list, not any one underlying table.
 */
export async function handleWorkQueue(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: WorkQueueAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "dashboard.read", authorizationOptions);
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
  const categoryParam = url.searchParams.get("category");
  const category: WorkItemCategory | "all" = isCategory(categoryParam) ? categoryParam : "all";

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const database = await repository.load();
    const allItems = visibleWorkQueue(buildWorkQueue(database), authorization.actor.permissions);
    const q = pagination.q?.toLowerCase() ?? null;
    const filtered = filterWorkQueue(allItems, category).filter(
      (item) => !q || item.title.toLowerCase().includes(q) || (item.studentInitial ?? "").toLowerCase().includes(q),
    );

    let startIndex = 0;
    if (pagination.cursor) {
      const cursorIndex = filtered.findIndex((item) => item.id === pagination.cursor!.id);
      startIndex = cursorIndex === -1 ? 0 : cursorIndex + 1;
    }
    const pageItems = filtered.slice(startIndex, startIndex + pagination.limit);
    const lastItem = pageItems[pageItems.length - 1] ?? null;
    const hasMore = startIndex + pagination.limit < filtered.length;

    return Response.json({
      items: pageItems,
      nextCursor: hasMore && lastItem ? encodeCursor({ sortKey: String(lastItem.priority), id: lastItem.id }) : null,
      pageSize: pagination.limit,
      total: filtered.length,
    });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.work_queue.failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "work_queue_failed" }, { status: 500 });
  }
}
