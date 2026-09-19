import ky from "ky";
import type { InsightsSummary } from "./insights";

/** Fetches GET /api/insights — see worker/insights-api.ts for the server side. */
export async function fetchInsightsSummary(): Promise<InsightsSummary> {
  return ky.get("/api/insights").json<InsightsSummary>();
}
