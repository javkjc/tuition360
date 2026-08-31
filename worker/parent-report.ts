import { D1EduTrackRepository } from "./repositories/d1-edutrack-repository";
import { CrossOriginRequestError, assertSameOriginMutation } from "@zeren/reusable-auth/security/request-security";

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pick(record: unknown, keys: readonly string[]): JsonRecord {
  if (!isRecord(record)) return {};
  return Object.fromEntries(keys.flatMap((key) => key in record ? [[key, record[key]] as const] : []));
}

export async function handleParentReport(request: Request, database: D1Database | undefined): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  if (!database) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const rawToken = new URL(request.url).pathname.slice("/api/parent/report/".length);
  if (rawToken.length === 0) return Response.json({ error: "parent_report_not_found" }, { status: 404 });
  let token: string;
  try {
    token = decodeURIComponent(rawToken);
  } catch (error: unknown) {
    if (error instanceof URIError) return Response.json({ error: "parent_report_not_found" }, { status: 404 });
    throw error;
  }
  const repository = new D1EduTrackRepository(database);
  if (request.method === "POST") {
    try {
      assertSameOriginMutation(request);
    } catch (error: unknown) {
      if (error instanceof CrossOriginRequestError) return Response.json({ error: "cross_origin_request" }, { status: 403 });
      throw error;
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch (error: unknown) {
      if (error instanceof SyntaxError) return Response.json({ error: "invalid_parent_report_request" }, { status: 400 });
      throw error;
    }
    if (!isRecord(body) || (body.decision !== "accepted" && body.decision !== "discussion_requested")) {
      return Response.json({ error: "invalid_parent_report_request" }, { status: 400 });
    }
    const result = await repository.recordParentDecision(token, body.decision);
    if (!result) return Response.json({ error: "parent_report_not_found" }, { status: 404 });
    return Response.json({
      decision: pick(result.decision, ["decision", "decidedAt"]),
    });
  }
  const result = await repository.findParentReport(token);
  if (!result) return Response.json({ error: "parent_report_not_found" }, { status: 404 });
  return Response.json({
    report: pick(result.report, [
      "id", "studentId", "enrolmentId", "type", "displayType", "versionNumber", "status", "publishedAt",
      "overallScore", "criterionBreakdown", "tierLabel", "recommendationCurriculumDefinitionId", "teacherSummary",
      "strengths", "developmentAreas",
    ]),
    student: pick(result.student, ["id", "initial"]),
    guardian: pick(result.guardian, ["relationship"]),
    recommendation: result.recommendation ? pick(result.recommendation, ["name"]) : null,
    decision: result.decision ? pick(result.decision, ["decision", "decidedAt"]) : null,
  });
}
