import ky from "ky";
import type { buildLessonRows } from "./selectors";

export type LessonListRow = ReturnType<typeof buildLessonRows>[number];

export type LessonsListResponse = Readonly<{
  readonly items: readonly LessonListRow[];
  readonly nextCursor: string | null;
  readonly pageSize: number;
  readonly total: number;
}>;

export type LessonsListQuery = Readonly<{
  readonly cursor?: string | null;
  readonly limit?: number;
  readonly q?: string;
  readonly status?: "completed" | "current" | "upcoming";
}>;

/** Fetches one page of GET /api/lessons/list — see lessons-list-api.ts for the server side. */
export async function fetchLessonsList(query: LessonsListQuery): Promise<LessonsListResponse> {
  const searchParams: Record<string, string> = {};
  if (query.cursor) searchParams.cursor = query.cursor;
  if (query.limit) searchParams.limit = String(query.limit);
  if (query.q) searchParams.q = query.q;
  if (query.status) searchParams.status = query.status;
  return ky.get("/api/lessons/list", { searchParams }).json<LessonsListResponse>();
}
