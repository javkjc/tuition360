import {
  extractTuition360Resource,
  type Tuition360Resource,
  type Tuition360ResourceEnvelope,
  type Tuition360ResourceResponse,
} from "../app/data/api-contract";
import { MemoryStorageAdapter } from "../app/data/storage";
import { EduTrackRepository } from "../app/data/repository";
import {
  DomainError,
  EduTrackService,
  type RecommendationDecision,
} from "../app/services/edu-track-service";
import {
  createApplicationRuntimeLogger,
  type ApplicationAuditEvent,
} from "@zeren/reusable-auth/integration";
import type { AccessIdentityConfiguration, D1PreparedStatementLike } from "@zeren/reusable-auth/auth";
import { createAuditLogger } from "@zeren/reusable-auth/logging";
import {
  authorizeTuition360Request,
  type Tuition360AuthEnvironment,
  type Tuition360AuthorizedRequest,
} from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields, type Tuition360D1Statement } from "./repositories/d1-edutrack-repository";
import { InvalidDomainTransitionError } from "./domain-validation";

type JsonRecord = Record<string, unknown>;
type T2Resource = "screenings" | "students" | "enrolments" | "reports";
type T2AuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function requestRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function commandValue(body: JsonRecord | null, key: string): JsonRecord | null {
  return body && isRecord(body[key]) ? body[key] : null;
}

function expectedRevision(body: JsonRecord | null): number | null {
  const value = body?.expectedRevision;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function scoresValue(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return null;
  return value;
}

function recommendationDecision(value: unknown): RecommendationDecision | null {
  return value === "pending" || value === "accepted" || value === "declined" ? value : null;
}

export function screeningMutationPermissions(command: string | null): readonly string[] {
  return command === "complete" || command === "decision"
    ? ["screenings.manage", "enrolments.manage"]
    : ["screenings.manage"];
}

function expectedRevisions(body: JsonRecord | null, resources: readonly T2Resource[]): ReadonlyMap<T2Resource, number> | null {
  const nested = body && isRecord(body.expectedRevisions) ? body.expectedRevisions : null;
  const entries = resources.map((resource) => {
    const value = resource === "screenings" ? body?.expectedRevision : nested?.[resource];
    return typeof value === "number" && Number.isInteger(value) && value >= 0 ? { resource, value } : null;
  });
  if (entries.some((entry) => entry === null)) return null;
  const result = new Map<T2Resource, number>();
  for (const entry of entries) {
    if (entry !== null) result.set(entry.resource, entry.value);
  }
  return result;
}

function conflict(revisions: ReadonlyMap<T2Resource, number>): Response {
  return Response.json({
    error: "resource_conflict",
    revisions: Object.fromEntries(revisions),
  }, { status: 409 });
}

function mutationEvent(
  action: string,
  targetType: string,
  targetId: string,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  metadata?: Readonly<Record<string, unknown>>,
): ApplicationAuditEvent {
  return {
    action,
    category: "APPLICATION",
    outcome: "SUCCESS",
    target: { type: targetType, id: targetId },
    before,
    after,
    ...(metadata === undefined ? {} : { metadata }),
  };
}

function screeningSummary(payload: unknown, screeningId: string): Readonly<Record<string, unknown>> {
  const sessions = isRecord(payload) && Array.isArray(payload.assessmentSessions) ? payload.assessmentSessions : [];
  const value = sessions.find((item) => isRecord(item) && item.id === screeningId);
  if (!isRecord(value)) return { exists: false, screeningId };
  const fields = ["id", "studentId", "status", "rubricVersionId", "assessmentVersionId", "overallScore", "tierResult", "recommendationCurriculumVersionId", "completedAt"];
  return {
    exists: true,
    screeningId,
    state: Object.fromEntries(fields.flatMap((field) => field in value ? [[field, value[field]] as const] : [])),
  };
}

function enrolmentSummary(payload: unknown, screeningId: string): Readonly<Record<string, unknown>> {
  const enrolments = isRecord(payload) && Array.isArray(payload.enrolments) ? payload.enrolments : [];
  const value = enrolments.find((item) => isRecord(item) && item.sourceScreeningId === screeningId);
  if (!isRecord(value)) return { exists: false, screeningId };
  return {
    exists: true,
    screeningId,
    state: Object.fromEntries(["id", "studentId", "curriculumVersionId", "status", "startDate", "updatedAt"].flatMap((field) => field in value ? [[field, value[field]] as const] : [])),
  };
}

function isNativeD1Statement(value: D1PreparedStatementLike): value is Tuition360D1Statement {
  return "raw" in value && typeof value.raw === "function";
}

function applicationAuditStatement(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  event: ApplicationAuditEvent,
): Tuition360D1Statement {
  if (!environment.DB) throw new Error("Production database is required for application audit");
  const statement = createAuditLogger(environment.DB, { requestId: authorization.requestId }).statement({
    actor: {
      userId: authorization.actor.id,
      ...(authorization.actor.displayName === null ? {} : { label: authorization.actor.displayName }),
      email: authorization.actor.email,
    },
    action: event.action,
    category: event.category,
    source: "APPLICATION",
    outcome: event.outcome,
    target: event.target,
    ...(event.before === undefined ? {} : { before: event.before }),
    ...(event.after === undefined ? {} : { after: event.after }),
    ...(event.metadata === undefined ? {} : { metadata: event.metadata }),
  });
  if (!isNativeD1Statement(statement)) throw new Error("Audit repository returned a non-D1 statement");
  return statement;
}

function resourceResponse(
  resource: Tuition360Resource,
  revision: number,
  envelope: Tuition360ResourceEnvelope,
): Tuition360ResourceResponse {
  return { resource, revision, payload: envelope.payload };
}

async function readScreenings(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: T2AuthorizationOptions): Promise<Response> {
  const authorization = await authorizeTuition360Request(request, environment, "screenings.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  try {
    return Response.json(await new D1EduTrackRepository(environment.DB, authorization.scope).readResource("screenings"));
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t2.screenings_read_failed", fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "screenings_read_failed" }, { status: 500 });
  }
}

async function readScreening(request: Request, environment: Tuition360AuthEnvironment, screeningId: string, authorizationOptions: T2AuthorizationOptions): Promise<Response> {
  const authorization = await authorizeTuition360Request(request, environment, "screenings.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  try {
    const database = await new D1EduTrackRepository(environment.DB, authorization.scope).loadForResources(["screenings", "students", "curricula"]);
    const screening = database.assessmentSessions.find((item) => item.id === screeningId && item.kind === "screening");
    if (!screening) return Response.json({ error: "screening_not_found" }, { status: 404 });
    const student = database.students.find((item) => item.id === screening.studentId);
    const assessmentVersion = database.assessmentVersions.find((item) => item.id === screening.assessmentVersionId);
    const rubricVersion = database.rubricVersions.find((item) => item.id === screening.rubricVersionId);
    const recommendation = screening.recommendationCurriculumVersionId
      ? database.curriculumVersions.find((item) => item.id === screening.recommendationCurriculumVersionId) ?? null
      : null;
    return Response.json({ screening, student: student ?? null, assessmentVersion: assessmentVersion ?? null, rubricVersion: rubricVersion ?? null, recommendation });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t2.screening_read_failed", fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "screening_read_failed" }, { status: 500 });
  }
}

async function handleSingleResourceMutation(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  resource: "screenings",
  body: JsonRecord | null,
  action: string,
  targetId: string,
  mutate: (service: EduTrackService) => unknown,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const revision = expectedRevision(body);
  if (revision === null) return Response.json({ error: "invalid_revision" }, { status: 400 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.readResource(resource);
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(await repository.load()));
    const result = mutate(new EduTrackService(localRepository, authorization.staffId));
    const after = extractTuition360Resource(localRepository.getSnapshot(), resource);
    const resultId = typeof result === "string" ? result : isRecord(result) && typeof result.id === "string" ? result.id : targetId;
    const audit = mutationEvent(action, "assessment_session", resultId, screeningSummary(before.payload, resultId), screeningSummary(after.payload, resultId));
    const nextRevision = await repository.replaceResource(after, revision, [applicationAuditStatement(environment, authorization, audit)]);
    if (nextRevision === null) return conflict(new Map([[resource, (await repository.readResource(resource)).revision]]));
    return Response.json(resourceResponse(resource, nextRevision, after));
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t2.screening_mutation_failed", fields: { action, errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "screening_mutation_failed" }, { status: 500 });
  }
}

async function createScreening(request: Request, environment: Tuition360AuthEnvironment, authorization: Tuition360AuthorizedRequest, body: JsonRecord | null): Promise<Response> {
  const command = commandValue(body, "screening");
  const studentId = stringValue(command?.studentId);
  const sessionId = command?.id === undefined ? undefined : stringValue(command.id);
  return studentId && (command?.id === undefined || sessionId !== null)
    ? handleSingleResourceMutation(environment, authorization, "screenings", body, "SCREENING_CREATED", "new", (service) => service.startScreening(studentId, undefined, sessionId ?? undefined))
    : Response.json({ error: "invalid_screening_request" }, { status: 400 });
}

async function mutateScreening(request: Request, environment: Tuition360AuthEnvironment, authorization: Tuition360AuthorizedRequest, screeningId: string, body: JsonRecord | null): Promise<Response> {
  const command = commandValue(body, "screening");
  const scores = scoresValue(command?.scores);
  const observations = stringValue(command?.observations);
  return scores && observations !== null
    ? handleSingleResourceMutation(environment, authorization, "screenings", body, "SCREENING_UPDATED", screeningId, (service) => service.saveScreeningProgress(screeningId, scores, observations))
    : Response.json({ error: "invalid_screening_request" }, { status: 400 });
}

async function completeScreening(request: Request, environment: Tuition360AuthEnvironment, authorization: Tuition360AuthorizedRequest, screeningId: string, body: JsonRecord | null): Promise<Response> {
  const command = commandValue(body, "screening");
  const scores = scoresValue(command?.scores);
  const observations = stringValue(command?.observations);
  const revisions = expectedRevisions(body, ["screenings", "students", "enrolments", "reports"]);
  if (!scores || observations === null || !revisions) return Response.json({ error: "invalid_screening_request" }, { status: 400 });
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.load();
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    new EduTrackService(localRepository, authorization.staffId).completeScreening(screeningId, scores, observations);
    const afterDatabase = localRepository.getSnapshot();
    const resources: readonly T2Resource[] = ["screenings", "students", "enrolments", "reports"];
    const envelopes = resources.map((resource) => extractTuition360Resource(afterDatabase, resource));
    const beforeScreening = extractTuition360Resource(before, "screenings");
    const afterScreening = extractTuition360Resource(afterDatabase, "screenings");
    const completed = afterDatabase.assessmentSessions.find((item) => item.id === screeningId);
    if (!completed) throw new DomainError(`Unknown screening: ${screeningId}`);
    const auditEvents: ApplicationAuditEvent[] = [
      mutationEvent("SCREENING_COMPLETED", "assessment_session", screeningId, screeningSummary(beforeScreening.payload, screeningId), screeningSummary(afterScreening.payload, screeningId), { criterionCount: completed.criterionResults.length }),
      mutationEvent("CURRICULUM_RECOMMENDED", "curriculum_version", completed.recommendationCurriculumVersionId ?? "unknown", { screeningId, exists: false }, { screeningId, curriculumVersionId: completed.recommendationCurriculumVersionId ?? null }),
    ];
    const writes = resources.map((resource, index) => {
      const envelope = envelopes[index];
      if (!envelope) throw new Error(`Missing ${resource} envelope`);
      return { envelope, expectedRevision: revisions.get(resource) ?? 0 };
    });
    const nextRevisions = await repository.replaceResources(writes, auditEvents.map((event) => applicationAuditStatement(environment, authorization, event)));
    if (nextRevisions === null) {
      const currentResources: readonly T2Resource[] = ["screenings", "students", "enrolments", "reports"];
      const current = await Promise.all(currentResources.map(async (resource) => [resource, (await repository.readResource(resource)).revision] as const));
      return conflict(new Map(current));
    }
    const responses = envelopes.map((envelope) => resourceResponse(envelope.resource, nextRevisions.get(envelope.resource) ?? 0, envelope));
    return Response.json({ responses });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t2.screening_completion_failed", fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "screening_completion_failed" }, { status: 500 });
  }
}

async function recordDecision(request: Request, environment: Tuition360AuthEnvironment, authorization: Tuition360AuthorizedRequest, screeningId: string, body: JsonRecord | null): Promise<Response> {
  const decision = recommendationDecision(body?.decision);
  const revision = expectedRevision(body);
  if (!decision || revision === null) return Response.json({ error: "invalid_screening_decision" }, { status: 400 });
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.readResource("enrolments");
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(await repository.load()));
    new EduTrackService(localRepository, authorization.staffId).recordRecommendationDecision(screeningId, decision);
    const after = extractTuition360Resource(localRepository.getSnapshot(), "enrolments");
    if (JSON.stringify(before.payload) === JSON.stringify(after.payload)) return Response.json(resourceResponse("enrolments", before.revision, after));
    const audit = mutationEvent("SCREENING_DECISION_RECORDED", "assessment_session", screeningId, enrolmentSummary(before.payload, screeningId), enrolmentSummary(after.payload, screeningId), { decision });
    const nextRevision = await repository.replaceResource(after, revision, [applicationAuditStatement(environment, authorization, audit)]);
    if (nextRevision === null) return conflict(new Map([["enrolments", (await repository.readResource("enrolments")).revision]]));
    return Response.json(resourceResponse("enrolments", nextRevision, after));
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t2.screening_decision_failed", fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "screening_decision_failed" }, { status: 500 });
  }
}

async function handleScreeningRequest(request: Request, environment: Tuition360AuthEnvironment, segments: readonly string[], authorizationOptions: T2AuthorizationOptions): Promise<Response> {
  const screeningId = segments[0] ?? null;
  const command = segments[1] ?? null;
  if (request.method === "GET") {
    if (!screeningId) return readScreenings(request, environment, authorizationOptions);
    if (!command) return readScreening(request, environment, screeningId, authorizationOptions);
    return Response.json({ error: "screening_not_found" }, { status: 404 });
  }
  const authorization = await authorizeTuition360Request(request, environment, "screenings.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  for (const permission of screeningMutationPermissions(command).slice(1)) {
    const enrolmentAuthorization = await authorizeTuition360Request(request, environment, permission, { ...authorizationOptions, mutation: true });
    if (enrolmentAuthorization instanceof Response) return enrolmentAuthorization;
  }
  const body = requestRecord(await request.json().catch(() => null));
  if (!screeningId && request.method === "POST") return createScreening(request, environment, authorization, body);
  if (screeningId && command === "complete" && request.method === "POST") return completeScreening(request, environment, authorization, screeningId, body);
  if (screeningId && command === "decision" && request.method === "POST") return recordDecision(request, environment, authorization, screeningId, body);
  if (screeningId && !command && request.method === "PATCH") return mutateScreening(request, environment, authorization, screeningId, body);
  return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
}

export async function handleT2Request(
  request: Request,
  environment: Tuition360AuthEnvironment,
  authorizationOptions: T2AuthorizationOptions = {},
): Promise<Response | null> {
  const pathname = new URL(request.url).pathname;
  if (pathname !== "/api/screenings" && !pathname.startsWith("/api/screenings/")) return null;
  const suffix = pathname.slice("/api/screenings".length).split("/").filter(Boolean);
  return handleScreeningRequest(request, environment, suffix, authorizationOptions);
}
