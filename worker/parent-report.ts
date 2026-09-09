import { D1EduTrackRepository } from "./repositories/d1-edutrack-repository";
import type { D1PreparedStatementLike } from "@zeren/reusable-auth/auth";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { createAuditLogger } from "@zeren/reusable-auth/logging";
import type { Tuition360D1Statement } from "./repositories/d1-edutrack-repository";
import { payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { CrossOriginRequestError, assertSameOriginMutation } from "@zeren/reusable-auth/security/request-security";
import { FULL_ACCESS_SCOPE } from "./integration/access-control/access-scope";

type JsonRecord = Readonly<Record<string, unknown>>;

// ---------------------------------------------------------------------------
// H1: app-level rate limiting on the guardian token-consumption endpoint.
//
// This is a best-effort, single-isolate in-memory limiter — it resets on
// isolate recycling and does not coordinate across the many isolates a
// Cloudflare Worker can run concurrently, so it is not a substitute for a
// real distributed limit. It exists to blunt casual token-guessing/scanning
// from a single client. Production deployments MUST pair this with a
// Cloudflare Rate Limiting rule (dashboard or `wrangler.toml` `[[rate_limiting]]`)
// bound to `/api/parent/report/*`, enforced at the edge before requests ever
// reach this code — that infrastructure-level rule is outside this repo.
// ---------------------------------------------------------------------------

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS_PER_WINDOW = 20;
const RATE_LIMIT_MAX_BACKOFF_MS = 30 * 60_000;
const RATE_LIMIT_MAX_TRACKED_KEYS = 5_000;

type RateLimitEntry = {
  windowStart: number;
  count: number;
  violations: number;
  blockedUntil: number;
};

const rateLimitState = new Map<string, RateLimitEntry>();

function rateLimitKey(request: Request, rawToken: string): string {
  const ip = request.headers.get("CF-Connecting-IP") ?? request.headers.get("X-Forwarded-For") ?? "unknown";
  return `${ip}:${rawToken.slice(0, 8)}`;
}

/** Evicts the oldest entries once the map grows unbounded, so a scan across many
 * distinct tokens/IPs can't hold memory forever in a long-lived isolate. */
function pruneRateLimitState(): void {
  if (rateLimitState.size <= RATE_LIMIT_MAX_TRACKED_KEYS) return;
  const excess = rateLimitState.size - RATE_LIMIT_MAX_TRACKED_KEYS;
  const oldestKeys = [...rateLimitState.keys()].slice(0, excess);
  for (const key of oldestKeys) rateLimitState.delete(key);
}

/** Fixed window request counting with exponential backoff once a caller exceeds
 * the window's limit: each additional violation doubles the lockout, capped. */
function checkRateLimit(key: string, now: number): { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number } {
  const entry = rateLimitState.get(key);
  if (entry && now < entry.blockedUntil) {
    return { allowed: false, retryAfterSeconds: Math.ceil((entry.blockedUntil - now) / 1000) };
  }
  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    rateLimitState.set(key, { windowStart: now, count: 1, violations: entry?.violations ?? 0, blockedUntil: 0 });
    pruneRateLimitState();
    return { allowed: true };
  }
  entry.count += 1;
  if (entry.count > RATE_LIMIT_MAX_REQUESTS_PER_WINDOW) {
    entry.violations += 1;
    const backoffMs = Math.min(RATE_LIMIT_WINDOW_MS * 2 ** entry.violations, RATE_LIMIT_MAX_BACKOFF_MS);
    entry.blockedUntil = now + backoffMs;
    return { allowed: false, retryAfterSeconds: Math.ceil(backoffMs / 1000) };
  }
  return { allowed: true };
}

function rateLimited(retryAfterSeconds: number): Response {
  return Response.json(
    { error: "rate_limited" },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}

function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store, private");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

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
  requestId: string,
): Tuition360D1Statement {
  const report = current.report;
  const guardian = current.guardian;
  if (!isRecord(report) || !isRecord(guardian) || typeof report.id !== "string" || typeof report.studentId !== "string" || typeof guardian.id !== "string") {
    throw new Error("Parent decision audit target is incomplete");
  }
  const statement = createAuditLogger(database, { requestId }).statement({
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

async function handleParentReportRequest(request: Request, database: D1Database | undefined, requestId: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  if (!database) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const rawToken = new URL(request.url).pathname.slice("/api/parent/report/".length);
  if (rawToken.length === 0) return Response.json({ error: "parent_report_not_found" }, { status: 404 });
  const throttle = checkRateLimit(rateLimitKey(request, rawToken), Date.now());
  if (!throttle.allowed) return rateLimited(throttle.retryAfterSeconds);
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
    const audit = isRecord(current.decision) ? null : parentDecisionAudit(database, current, body.decision, requestId);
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
      "takeHomeNotesCount", "screeningBaselineScore", "reviewOutcome", "recommendation",
    ]),
    student: pick(result.student, ["id", "initial"]),
    guardian: pick(result.guardian, ["relationship"]),
    recommendation: result.recommendation ? pick(result.recommendation, ["name"]) : null,
    decision: result.decision ? pick(result.decision, ["decision", "decidedAt"]) : null,
    actionableRecommendation: result.actionableRecommendation === true,
  });
}

export async function handleParentReport(request: Request, database: D1Database | undefined): Promise<Response> {
  const requestId = request.headers.get("X-Request-Id") || crypto.randomUUID();
  try {
    // H2: every response on this guardian-facing, unauthenticated-by-design path must
    // never be cached by an intermediary or the browser — it carries a student's
    // personal record keyed only by a bearer token in the URL.
    return withNoStore(await handleParentReportRequest(request, database, requestId));
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId }).error({
      event: "tuition360.parent_report.failed",
      fields: {
        errorName: error instanceof Error ? error.name : "UnknownError",
        ...payloadIntegrityLogFields(error),
      },
    });
    return withNoStore(Response.json({ error: "parent_report_failed" }, { status: 500 }));
  }
}
