import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { errorName, type AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";
import { isSearchQueryValid, normalizeSearchQuery, SEARCH_RESULTS_PER_GROUP, type GlobalSearchResponse } from "../app/data/search";
import { studentStatusLabel } from "../app/lib/domain/status-labels";

type SearchAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

/**
 * GET /api/search — bounded, permission-aware, parameterized global search
 * across students, guardians, curricula, and reports (by student/context).
 * See docs/product for the full contract this implements:
 *
 *   - minimum query length: 2 characters (after trimming)
 *   - maximum query length: 100 characters
 *   - max results per group: 8
 *   - ordering: alphabetical by matched name (id as a stable tiebreaker),
 *     same convention as every other list endpoint in this app
 *   - empty result: 200 with empty arrays per group, never an error
 *   - special characters: SQL LIKE metacharacters (%, _) in the query are
 *     escaped before binding (see likePattern() in the repository), so a
 *     literal % or _ in a name searches for that literal character
 *   - Unicode: substring matching relies on SQLite's native LIKE, which
 *     case-folds ASCII but is case-sensitive for non-ASCII text (no ICU
 *     extension loaded) — an exact-case Unicode substring still matches
 *   - every query is parameterized (`.bind(...)`); no group ever
 *     string-builds a value into SQL text
 *
 * Each group is only populated if the caller holds that resource's own
 * read permission (students.read gates students+guardians, since guardian
 * records are a student sub-resource everywhere else in this app;
 * curricula.read gates curricula; reports.read gates reports) — a caller
 * missing a permission gets an empty array for that group, never a 403 for
 * the whole request, so a partially-privileged role still gets useful
 * results for what it can see. The endpoint call itself still requires
 * `students.read` as a baseline (search is meaningless with no read access
 * at all), matching the minimum permission every default role holds.
 */
export async function handleSearch(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: SearchAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "students.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const url = new URL(request.url);
  const q = normalizeSearchQuery(url.searchParams.get("q") ?? "");
  if (q.length === 0) return Response.json({ error: "query_too_short" }, { status: 400 });
  if (!isSearchQueryValid(q)) {
    return Response.json({ error: q.length < 2 ? "query_too_short" : "query_too_long" }, { status: 400 });
  }

  const permissions = new Set(authorization.actor.permissions);

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);

    const [students, guardianResult, curricula, reportResult] = await Promise.all([
      permissions.has("students.read") ? repository.searchStudents(q, SEARCH_RESULTS_PER_GROUP) : Promise.resolve([]),
      permissions.has("students.read") ? repository.searchGuardians(q, SEARCH_RESULTS_PER_GROUP) : Promise.resolve({ guardians: [], studentsByGuardianId: new Map() }),
      permissions.has("curricula.read") ? repository.searchCurricula(q, SEARCH_RESULTS_PER_GROUP) : Promise.resolve([]),
      permissions.has("reports.read") ? repository.searchReports(q, SEARCH_RESULTS_PER_GROUP) : Promise.resolve({ reports: [], studentsById: new Map() }),
    ]);

    const body: GlobalSearchResponse = {
      query: q,
      groups: {
        students: students.map((student) => ({
          id: student.id,
          name: student.name,
          status: studentStatusLabel(student.status),
          href: `/students/${student.id}`,
        })),
        guardians: guardianResult.guardians.map((guardian) => {
          const student = guardianResult.studentsByGuardianId.get(guardian.id) ?? null;
          return {
            id: guardian.id,
            name: guardian.name,
            relationship: guardian.relationship,
            studentId: student?.id ?? null,
            studentName: student?.name ?? null,
            href: student ? `/students/${student.id}` : null,
          };
        }),
        curricula: curricula.map((definition) => ({
          id: definition.id,
          name: definition.name,
          code: definition.code,
          href: `/curriculum/${definition.id}`,
        })),
        reports: reportResult.reports.map((report) => {
          const student = reportResult.studentsById.get(report.studentId) ?? null;
          return {
            id: report.id,
            studentId: report.studentId,
            studentName: student?.name ?? null,
            displayType: report.displayType,
            publishedAt: report.publishedAt,
            href: `/reports/${report.id}`,
          };
        }),
      },
    };
    return Response.json(body);
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.search.failed",
      fields: { errorName: errorName(error), ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "search_failed" }, { status: 500 });
  }
}
