import ky from "ky";
import type { WorkItem, WorkItemCategory } from "./work-queue";

export type WorkQueueListResponse = Readonly<{
  readonly items: readonly WorkItem[];
  readonly nextCursor: string | null;
  readonly pageSize: number;
  readonly total: number;
}>;

export type WorkQueueListQuery = Readonly<{
  readonly cursor?: string | null;
  readonly limit?: number;
  readonly q?: string;
  readonly category?: WorkItemCategory | "all";
}>;

/** Fetches one page of GET /api/work-queue — see work-queue-api.ts for the server side. */
export async function fetchWorkQueueList(query: WorkQueueListQuery): Promise<WorkQueueListResponse> {
  const searchParams: Record<string, string> = {};
  if (query.cursor) searchParams.cursor = query.cursor;
  if (query.limit) searchParams.limit = String(query.limit);
  if (query.q) searchParams.q = query.q;
  if (query.category && query.category !== "all") searchParams.category = query.category;
  return ky.get("/api/work-queue", { searchParams }).json<WorkQueueListResponse>();
}
