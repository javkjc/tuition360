import ky from "ky";
import type { buildReviewRows } from "./selectors";

export type ReviewListRow = ReturnType<typeof buildReviewRows>[number];

export type ReviewsListResponse = Readonly<{
  readonly items: readonly ReviewListRow[];
  readonly nextCursor: string | null;
  readonly pageSize: number;
  readonly total: number;
}>;

export type ReviewsListQuery = Readonly<{
  readonly cursor?: string | null;
  readonly limit?: number;
  readonly q?: string;
  readonly kind?: "mid_review" | "final_review";
}>;

/** Fetches one page of GET /api/reviews/list — see reviews-list-api.ts for the server side. */
export async function fetchReviewsList(query: ReviewsListQuery): Promise<ReviewsListResponse> {
  const searchParams: Record<string, string> = {};
  if (query.cursor) searchParams.cursor = query.cursor;
  if (query.limit) searchParams.limit = String(query.limit);
  if (query.q) searchParams.q = query.q;
  if (query.kind) searchParams.kind = query.kind;
  return ky.get("/api/reviews/list", { searchParams }).json<ReviewsListResponse>();
}
