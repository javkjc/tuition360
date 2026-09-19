import ky from "ky";
import type { GlobalSearchResponse } from "./search";

/** Fetches GET /api/search — see worker/search-api.ts for the server side and app/data/search.ts for the shared contract. */
export async function fetchGlobalSearch(query: string): Promise<GlobalSearchResponse> {
  return ky.get("/api/search", { searchParams: { q: query } }).json<GlobalSearchResponse>();
}
