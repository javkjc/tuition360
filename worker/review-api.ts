import {
  createApplicationRuntimeLogger,
  type ApplicationAuditEvent,
} from "@zeren/reusable-auth/integration";
import {
  authorizeTuition360Request,
  type Tuition360AuthEnvironment,
  type Tuition360AuthorizedRequest,
} from "./integration/access-control/route-guard";
import { applicationAuditStatement } from "./t1-api";
import { D1EduTrackRepository, payloadIntegrityLogFields, type Tuition360D1Statement } from "./repositories/d1-edutrack-repository";
import { EduTrackRepository } from "../app/data/repository";
import { MemoryStorageAdapter } from "../app/data/storage";
import {
  DomainError,
  EduTrackService,
  type CompleteReviewDetails,
  type UpdateReviewInput,
} from "../app/services/edu-track-service";
import type {
  ActivityRecord,
  AssessmentSession,
  Enrolment,
  ReportVersion,
  Review,
  ReviewKind,
  ReviewOutcome,
} from "../app/lib/domain/types";
import type { Tuition360Resource } from "../app/data/api-contract";
import { InvalidDomainTransitionError } from "./domain-validation";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type JsonRecord = Record<string, unknown>;
type ReviewAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function entityRevisionValue(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

function stringArray(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
}

function outcomeValue(value: unknown): ReviewOutcome | null {
  return value === null || value === undefined || value === "progressing" || value === "needs_support" || value === "completed"
    ? value === undefined ? null : value as ReviewOutcome | null
    : null;
}

function expectedRevisions(body: JsonRecord | null, resources: readonly Tuition360Resource[]): ReadonlyMap<Tuition360Resource, number> | null {
  const nested = isRecord(body?.expectedRevisions) ? body.expectedRevisions : null;
  const entries = resources.map((resource) => {
    const value = nested?.[resource] ?? (resources.length === 1 ? body?.expectedRevision : undefined);
    const revision = numberValue(value);
    return revision === null ? null : [resource, revision] as const;
  });
  return entries.some((entry) => entry === null) ? null : new Map(entries as Array<readonly [Tuition360Resource, number]>);
}

function reviewRevision(body: JsonRecord | null): number | null {
  return entityRevisionValue(body?.revision);
}

function reviewScores(value: unknown): string[] | null {
  const review = isRecord(value) ? value : null;
  return stringArray(review?.scores);
}

function reviewObservations(value: unknown): string | null {
  const review = isRecord(value) ? value : null;
  return stringValue(review?.observations);
}

function reviewRecommendation(value: unknown): string | null {
  const review = isRecord(value) ? value : null;
  if (review?.recommendation === undefined || review.recommendation === null) return null;
  return stringValue(review.recommendation);
}

function reviewOutcome(value: unknown): ReviewOutcome | null {
  const review = isRecord(value) ? value : null;
  const outcome = outcomeValue(review?.outcome);
  return review?.outcome !== undefined && outcome === null ? null : outcome;
}

function hasInvalidOutcome(value: unknown): boolean {
  const review = isRecord(value) ? value : null;
  return review?.outcome !== undefined
    && review.outcome !== null
    && reviewOutcome(value) === null;
}

function hasInvalidRecommendation(value: unknown): boolean {
  const review = isRecord(value) ? value : null;
  return review?.recommendation !== undefined
    && review.recommendation !== null
    && typeof review.recommendation !== "string";
}

function mutationPermissions(command: "start" | "update" | "complete", kind?: ReviewKind): readonly string[] {
  if (command === "complete") {
    return kind === "final_review"
      ? ["reviews.manage", "reports.manage", "reports.publish", "enrolments.manage"]
      : ["reviews.manage", "reports.manage", "reports.publish"];
  }
  return ["reviews.manage"];
}

export function reviewMutationPermissions(command: "start" | "update" | "complete", kind?: ReviewKind): readonly string[] {
  return mutationPermissions(command, kind);
}

function conflict(revisions: ReadonlyMap<Tuition360Resource, number>): Response {
  return Response.json({ error: "resource_conflict", revisions: Object.fromEntries(revisions) }, { status: 409 });
}

function changedEntities<T extends { readonly id: string }>(before: readonly T[], after: readonly T[]): readonly T[] {
  const previous = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
  return after.filter((item) => previous.get(item.id) !== JSON.stringify(item));
}

function summary(items: readonly { readonly id: string; readonly status?: string }[], id: string): Readonly<Record<string, unknown>> {
  const item = items.find((candidate) => candidate.id === id);
  return { id, exists: item !== undefined, status: item?.status ?? null };
}

function reviewResponse(revision: number, reviews: readonly Review[], sessions: readonly AssessmentSession[], activityRecords: readonly ActivityRecord[]): Readonly<Record<string, unknown>> {
  return { resource: "reviews", revision, patch: { reviews, assessmentSessions: sessions, activityRecords } };
}

function reportResponse(revision: number, reports: readonly ReportVersion[]): Readonly<Record<string, unknown>> {
  return { resource: "reports", revision, patch: { reportVersions: reports, reportShares: [], parentDecisions: [], activityRecords: [] } };
}

function enrolmentResponse(revision: number, enrolments: readonly Enrolment[]) {
  return { resource: "enrolments", revision, patch: { enrolments, activityRecords: [] } };
}

async function currentRevisions(repository: D1EduTrackRepository, resources: readonly Tuition360Resource[]): Promise<ReadonlyMap<Tuition360Resource, number>> {
  const entries = await Promise.all(resources.map(async (resource) => [resource, (await repository.readResource(resource)).revision] as const));
  return new Map(entries);
}

function buildResponses(
  before: ReturnType<EduTrackRepository["getSnapshot"]>,
  after: ReturnType<EduTrackRepository["getSnapshot"]>,
  revisions: ReadonlyMap<Tuition360Resource, number>,
): readonly Readonly<Record<string, unknown>>[] {
  const reviewChanges = changedEntities(before.reviews, after.reviews);
  const sessionChanges = changedEntities(before.assessmentSessions, after.assessmentSessions).filter((session) => session.kind !== "screening");
  const activityChanges = changedEntities(before.activityRecords, after.activityRecords);
  const reportChanges = changedEntities(before.reportVersions, after.reportVersions);
  const enrolmentChanges = changedEntities(before.enrolments, after.enrolments);
  return [
    reviewResponse(revisions.get("reviews") ?? 0, reviewChanges, sessionChanges, activityChanges),
    ...(reportChanges.length > 0 ? [reportResponse(revisions.get("reports") ?? 0, reportChanges)] : []),
    ...(enrolmentChanges.length > 0 ? [enrolmentResponse(revisions.get("enrolments") ?? 0, enrolmentChanges)] : []),
  ];
}

function auditEvent(action: string, review: Review, before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>): ApplicationAuditEvent {
  return { action, category: "APPLICATION", outcome: "SUCCESS", target: { type: "curriculum_review", id: review.id }, before, after };
}

async function executeReviewMutation(
  request: Request,
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  reviewId: string,
  operation: "start" | "update" | "complete",
  body: JsonRecord,
  authorizationOptions: ReviewAuthorizationOptions,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.load();
    const current = before.reviews.find((review) => review.id === reviewId);
    if (!current) return Response.json({ error: "review_not_found" }, { status: 404 });
    const entityRevision = reviewRevision(body);
    if (entityRevision === null) return Response.json({ error: "invalid_review_request" }, { status: 400 });
    const isCompletedRetry = operation === "complete" && current.status === "completed";
    if (entityRevision !== (current.revision ?? 1) && !isCompletedRetry) {
      return conflict(new Map([["reviews", await repository.readResource("reviews").then((resource) => resource.revision)]]));
    }
    const permissions = mutationPermissions(operation, current.kind);
    for (const permission of permissions.slice(1)) {
      const permissionResult = await authorizeTuition360Request(request, environment, permission, { ...authorizationOptions, mutation: true });
      if (permissionResult instanceof Response) return permissionResult;
    }
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    const service = new EduTrackService(localRepository, authorization.staffId);
    if (operation === "start") {
      service.startReview(reviewId, entityRevision);
    } else if (operation === "update") {
      const scores = reviewScores(body.review);
      const observations = reviewObservations(body.review);
      const outcome = reviewOutcome(body.review);
      const recommendation = reviewRecommendation(body.review);
      if (!scores || observations === null || hasInvalidOutcome(body.review) || hasInvalidRecommendation(body.review)) return Response.json({ error: "invalid_review_request" }, { status: 400 });
      const input: UpdateReviewInput = { scores, observations, outcome, recommendation, expectedRevision: entityRevision };
      service.updateReview(reviewId, input);
    } else {
      const scores = reviewScores(body.review);
      const observations = reviewObservations(body.review);
      const outcome = reviewOutcome(body.review);
      const recommendation = reviewRecommendation(body.review);
      if (!scores || observations === null || outcome === null || hasInvalidRecommendation(body.review) || !isRecord(body.review) || body.review.recommendation === undefined) return Response.json({ error: "invalid_review_request" }, { status: 400 });
      const details: CompleteReviewDetails = {
        outcome,
        recommendation,
        expectedRevision: entityRevision,
      };
      service.completeReview(reviewId, scores, observations, details);
    }
    const after = localRepository.getSnapshot();
    const review = after.reviews.find((item) => item.id === reviewId);
    const session = review?.sessionId ? after.assessmentSessions.find((item) => item.id === review.sessionId) : null;
    if (!review || !session) throw new DomainError("Review session missing after mutation");
    const changedReports = changedEntities(before.reportVersions, after.reportVersions);
    const report = changedReports.find((item) => item.reviewId === review.id && item.status === "current") ?? null;
    const supersededReport = changedReports.find((item) => item.status === "superseded") ?? null;
    const enrolment = changedEntities(before.enrolments, after.enrolments).find((item) => item.id === review.enrolmentId) ?? null;
    const resources: Tuition360Resource[] = ["reviews"];
    if (report || supersededReport) resources.push("reports");
    if (enrolment) resources.push("enrolments");
    const revisions = expectedRevisions(body, resources);
    if (!revisions) return Response.json({ error: "invalid_review_request" }, { status: 400 });
    const changed = changedEntities(before.reviews, after.reviews).length > 0 || changedEntities(before.assessmentSessions, after.assessmentSessions).length > 0 || changedReports.length > 0 || enrolment !== null;
    if (!changed) {
      const currentRevisionMap = await currentRevisions(repository, resources);
      const emptyResponses = buildResponses(before, before, currentRevisionMap);
      return Response.json({ responses: emptyResponses });
    }
    const auditEvents = operation === "complete"
      ? [
        auditEvent("CURRICULUM_REVIEW_COMPLETED", review, summary(before.reviews, reviewId), summary(after.reviews, reviewId)),
        auditEvent("REPORT_FINALIZED", review, { id: report?.id ?? "unknown", status: "draft" }, { id: report?.id ?? "unknown", status: "current", versionNumber: report?.versionNumber ?? null }),
      ]
      : [auditEvent(operation === "start" ? "CURRICULUM_REVIEW_STARTED" : "CURRICULUM_REVIEW_UPDATED", review, summary(before.reviews, reviewId), summary(after.reviews, reviewId))];
    const auditStatements: Tuition360D1Statement[] = auditEvents.map((event) => applicationAuditStatement(environment, authorization, event));
    const next = await repository.persistReviewMutation({ review, assessmentSession: session, report, supersededReport, enrolment, activityRecords: changedEntities(before.activityRecords, after.activityRecords), expectedRevisions: revisions }, auditStatements);
    if (next === null) return conflict(await currentRevisions(repository, resources));
    return Response.json({ responses: buildResponses(before, after, next) });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.review.mutation_failed",
      fields: { operation, errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "review_mutation_failed" }, { status: 500 });
  }
}

export async function handleReviewRequest(request: Request, environment: Tuition360AuthEnvironment, segments: readonly string[], authorizationOptions: ReviewAuthorizationOptions = {}): Promise<Response | null> {
  if (request.method === "GET") {
    const authorization = await authorizeTuition360Request(request, environment, "reviews.read", authorizationOptions);
    if (authorization instanceof Response) return authorization;
    if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
    try {
      const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
      const reviewId = segments[0] ?? null;
      if (!reviewId) return Response.json(await repository.readResource("reviews"));
      const bundle = await repository.getReviewBundle(reviewId);
      return bundle ? Response.json(bundle) : Response.json({ error: "review_not_found" }, { status: 404 });
    } catch (error: unknown) {
      createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.review.read_failed", fields: { errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
      return Response.json({ error: "review_read_failed" }, { status: 500 });
    }
  }
  if (request.method !== "POST" && request.method !== "PATCH") return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
  const reviewId = segments[0] ?? null;
  const command = segments[1] ?? null;
  if (!reviewId || (request.method === "POST" && command !== "start" && command !== "complete") || (request.method === "PATCH" && command !== null)) return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
  const authorization = await authorizeTuition360Request(request, environment, "reviews.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!body) return Response.json({ error: "invalid_review_request" }, { status: 400 });
  return executeReviewMutation(request, environment, authorization, reviewId, request.method === "PATCH" ? "update" : command === "start" ? "start" : "complete", body, authorizationOptions);
}
