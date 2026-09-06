import { D1EduTrackRepository } from "./repositories/d1-edutrack-repository";
import type { D1PreparedStatementLike } from "@zeren/reusable-auth/auth";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { createAuditLogger } from "@zeren/reusable-auth/logging";
import type { Tuition360D1Statement } from "./repositories/d1-edutrack-repository";
import { payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { CrossOriginRequestError, assertSameOriginMutation } from "@zeren/reusable-auth/security/request-security";
import { FULL_ACCESS_SCOPE } from "./integration/access-control/access-scope";

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pick(record: unknown, keys: readonly string[]): JsonRecord {
  if (!isRecord(record)) return {};
  return Object.fromEntries(keys.flatMap((key) => key in record ? [[key, record[key]] as const] : []));
}

function isNativeD1Statement(value: D1PreparedStatementLike): value is Tuition360D1Statement {
  return "raw" in value && typeof value.raw === "function";
}

function parentDecisionAudit(
  database: D1Database,
  current: Readonly<Record<string, unknown>>,
  decision: "accepted" | "discussion_requested",
): Tuition360D1Statement {
  const report = current.report;
  const guardian = current.guardian;
  if (!isRecord(report) || !isRecord(guardian) || typeof report.id !== "string" || typeof report.studentId !== "string" || typeof guardian.id !== "string") {
    throw new Error("Parent decision audit target is incomplete");
  }
  const statement = createAuditLogger(database, { requestId: crypto.randomUUID() }).statement({
    actor: null,
    action: "PARENT_DECISION_RECORDED",
    category: "APPLICATION",
    source: "APPLICATION",
    outcome: "SUCCESS",
    target: { type: "report_version", id: report.id },
    before: { decision: null },
    after: { decision },
    metadata: {
      guardianId: guardian.id,
      studentId: report.studentId,
      sourceScreeningId: typeof report.sessionId === "string" ? report.sessionId : null,
      curriculumVersionId: typeof report.recommendationCurriculumVersionId === "string" ? report.recommendationCurriculumVersionId : null,
    },
  });
  if (!isNativeD1Statement(statement)) throw new Error("Audit repository returned a non-D1 statement");
  return statement;
}

async function handleParentReportRequest(request: Request, database: D1Database | undefined): Promise<Response> {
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
  // This is the guardian token-based access path (out of scope for staff row-level
  // scoping): ownership is established entirely by the hashed share token inside
  // findParentReport/recordParentDecision, which never call the scoped read/list
  // methods below. Full access here is intentional, not a bypass.
  const repository = new D1EduTrackRepository(database, FULL_ACCESS_SCOPE);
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
    const current = await repository.findParentReport(token);
    if (!current) return Response.json({ error: "parent_report_not_found" }, { status: 404 });
    const audit = isRecord(current.decision) ? null : parentDecisionAudit(database, current, body.decision);
    const result = await repository.recordParentDecision(token, body.decision, audit);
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
      "overallScore", "criterionBreakdown", "tierLabel", "recommendationCurriculumDefinitionId", "recommendationCurriculumVersionId", "sessionId", "teacherSummary",
      "strengths", "developmentAreas", "reviewId", "curriculumVersionId", "lessonsCompleted", "lessonsTotal",
      "takeHomeCompleted", "takeHomeAssigned", "screeningBaselineScore", "reviewOutcome", "recommendation",
    ]),
    student: pick(result.student, ["id", "initial"]),
    guardian: pick(result.guardian, ["relationship"]),
    recommendation: result.recommendation ? pick(result.recommendation, ["name"]) : null,
    decision: result.decision ? pick(result.decision, ["decision", "decidedAt"]) : null,
    actionableRecommendation: result.actionableRecommendation === true,
  });
}

export async function handleParentReport(request: Request, database: D1Database | undefined): Promise<Response> {
  const requestId = crypto.randomUUID();
  try {
    return await handleParentReportRequest(request, database);
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId }).error({
      event: "tuition360.parent_report.failed",
      fields: {
        errorName: error instanceof Error ? error.name : "UnknownError",
        ...payloadIntegrityLogFields(error),
      },
    });
    return Response.json({ error: "parent_report_failed" }, { status: 500 });
  }
}
