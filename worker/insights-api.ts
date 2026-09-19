import { buildInsightsSummary } from "../app/data/insights";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type InsightsAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

/**
 * GET /api/insights — the derived, read-only management analytics summary
 * (student journey stages, pending work distribution, curriculum usage,
 * review outcomes, report/share states). Built entirely from existing
 * domain state via `buildInsightsSummary` (app/data/insights.ts) — no
 * persisted aggregate tables, no fabricated metrics.
 *
 * Requires `dashboard.read`, same gate as GET /api/work-queue: a TEACHER
 * holding that permission sees insights scoped to their own students (the
 * repository load is scope-filtered per row, same as every other endpoint),
 * a CENTRE_ADMIN sees the centre-wide picture. The response is always a
 * small, bounded set of counts — never the underlying record collections —
 * so there is nothing here for a lower-privileged caller to over-fetch.
 */
export async function handleInsights(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: InsightsAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "dashboard.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const database = await repository.load();
    const summary = buildInsightsSummary(database, authorization.actor.permissions);
    return Response.json(summary);
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.insights.failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "insights_failed" }, { status: 500 });
  }
}
