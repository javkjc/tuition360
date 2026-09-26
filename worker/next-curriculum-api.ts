import {
  authorizeTuition360Request,
  type Tuition360AuthEnvironment,
  type Tuition360AuthorizedRequest,
} from "./integration/access-control/route-guard";
import { applicationAuditStatement } from "./t1-api";
import { D1EduTrackRepository, payloadIntegrityLogFields, type Tuition360D1Statement } from "./repositories/d1-edutrack-repository";
import { EduTrackRepository } from "../app/data/repository";
import { MemoryStorageAdapter } from "../app/data/storage";
import { DomainError, EduTrackService, type CreateNextEnrolmentInput, type CreateProgressionEnrolmentInput } from "../app/services/edu-track-service";
import type { ActivityRecord, Enrolment, Review } from "../app/lib/domain/types";
import { InvalidDomainTransitionError } from "./domain-validation";
import { createApplicationRuntimeLogger, type ApplicationAuditEvent } from "@zeren/reusable-auth/integration";
import { errorName, type AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function expectedRevisions(body: JsonRecord): ReadonlyMap<"enrolments" | "reviews", number> | null {
  const nested = isRecord(body.expectedRevisions) ? body.expectedRevisions : null;
  const enrolments = numberValue(nested?.enrolments ?? body.expectedRevision);
  const reviews = numberValue(nested?.reviews);
  return enrolments === null || reviews === null ? null : new Map([["enrolments", enrolments], ["reviews", reviews]]);
}

function enrolmentResponse(revision: number, enrolment: Enrolment, activityRecords: readonly ActivityRecord[] = []): Readonly<Record<string, unknown>> {
  return { resource: "enrolments", revision, patch: { enrolments: [enrolment], activityRecords } };
}

function reviewsResponse(revision: number, reviews: readonly Review[]): Readonly<Record<string, unknown>> {
  return { resource: "reviews", revision, patch: { reviews, assessmentSessions: [], activityRecords: [] } };
}

function auditEvent(enrolment: Enrolment): ApplicationAuditEvent {
  return {
    action: "NEXT_CURRICULUM_ENROLMENT_CREATED",
    category: "APPLICATION",
    outcome: "SUCCESS",
    target: { type: "enrolment", id: enrolment.id },
    metadata: {
      previousEnrolmentId: enrolment.previousEnrolmentId,
      sourceReviewId: enrolment.sourceReviewId,
      newEnrolmentId: enrolment.id,
      curriculumVersionId: enrolment.curriculumVersionId,
    },
  };
}

/** E1 (next-version-local/provisional). */
function progressionAuditEvent(enrolment: Enrolment): ApplicationAuditEvent {
  return {
    action: "PROGRESSION_ENROLMENT_CREATED",
    category: "APPLICATION",
    outcome: "SUCCESS",
    target: { type: "enrolment", id: enrolment.id },
    metadata: {
      predecessorEnrolmentId: enrolment.predecessorEnrolmentId,
      newEnrolmentId: enrolment.id,
      curriculumVersionId: enrolment.curriculumVersionId,
    },
  };
}

function conflict(revisions: ReadonlyMap<"enrolments" | "reviews", number>): Response {
  return Response.json({ error: "resource_conflict", revisions: Object.fromEntries(revisions) }, { status: 409 });
}

async function authorizeSideEffects(
  request: Request,
  environment: Tuition360AuthEnvironment,
  authorizationOptions: Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">> = {},
): Promise<Tuition360AuthorizedRequest | Response> {
  const authorization = await authorizeTuition360Request(request, environment, "enrolments.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  for (const permission of ["reviews.read", "curricula.read"] as const) {
    const result = await authorizeTuition360Request(request, environment, permission, authorizationOptions);
    if (result instanceof Response) return result;
  }
  return authorization;
}

export async function handleNextCurriculumRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  segments: readonly string[],
  authorizationOptions: Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">> = {},
): Promise<Response | null> {
  if (segments.length !== 2 || segments[1] !== "next") return null;
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const authorization = await authorizeSideEffects(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const bodyValue: unknown = await request.json().catch(() => null);
  if (!isRecord(bodyValue)) return Response.json({ error: "invalid_next_curriculum_request" }, { status: 400 });
  const previousEnrolmentId = segments[0] ?? null;
  const sourceReviewId = stringValue(bodyValue.sourceReviewId);
  const enrolmentId = bodyValue.enrolmentId === undefined ? undefined : stringValue(bodyValue.enrolmentId);
  const curriculumId = stringValue(bodyValue.curriculumId);
  const curriculumVersionId = stringValue(bodyValue.curriculumVersionId);
  const studentId = bodyValue.studentId === undefined ? undefined : stringValue(bodyValue.studentId);
  const teacherId = bodyValue.teacherId === undefined ? undefined : stringValue(bodyValue.teacherId);
  const revisions = expectedRevisions(bodyValue);
  if (!previousEnrolmentId || !sourceReviewId || !curriculumId || !curriculumVersionId || (bodyValue.enrolmentId !== undefined && enrolmentId === null) || (bodyValue.studentId !== undefined && studentId === null) || (bodyValue.teacherId !== undefined && teacherId === null) || !revisions) {
    return Response.json({ error: "invalid_next_curriculum_request" }, { status: 400 });
  }

  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.load();
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    const service = new EduTrackService(localRepository, authorization.staffId);
    const input: CreateNextEnrolmentInput = {
      curriculumId,
      curriculumVersionId,
      ...(studentId === null ? {} : { studentId }),
      ...(teacherId === null ? {} : { teacherId }),
      ...(enrolmentId === null ? {} : { enrolmentId }),
    };
    const enrolment = await service.createNextEnrolment(previousEnrolmentId, sourceReviewId, input);
    const currentRevisions = new Map<"enrolments" | "reviews", number>([
      ["enrolments", await repository.readResource("enrolments").then((resource) => resource.revision)],
      ["reviews", await repository.readResource("reviews").then((resource) => resource.revision)],
    ]);
    const existing = before.enrolments.find((item) => item.id === enrolment.id);
    if (existing) {
      return Response.json({
        responses: [
          enrolmentResponse(currentRevisions.get("enrolments") ?? 0, existing),
          reviewsResponse(currentRevisions.get("reviews") ?? 0, []),
        ],
      });
    }
    if (currentRevisions.get("enrolments") !== revisions.get("enrolments") || currentRevisions.get("reviews") !== revisions.get("reviews")) return conflict(currentRevisions);

    const after = localRepository.getSnapshot();
    const created = after.enrolments.find((item) => item.id === enrolment.id);
    if (!created) throw new DomainError("Next enrolment missing after mutation");
    const activityRecords = after.activityRecords.filter((item) => !before.activityRecords.some((candidate) => candidate.id === item.id));
    const reviews = after.reviews.filter((item) => !before.reviews.some((candidate) => candidate.id === item.id));
    const auditStatements: readonly Tuition360D1Statement[] = [applicationAuditStatement(environment, authorization, auditEvent(created))];
    const next = await repository.persistNextEnrolment({ enrolment: created, reviews, activityRecords, expectedRevisions: revisions }, auditStatements);
    if (next === null) return conflict(new Map([
      ["enrolments", await repository.readResource("enrolments").then((resource) => resource.revision)],
      ["reviews", await repository.readResource("reviews").then((resource) => resource.revision)],
    ]));
    return Response.json({
      responses: [
        enrolmentResponse(next.get("enrolments") ?? 0, created, activityRecords),
        reviewsResponse(next.get("reviews") ?? 0, reviews),
      ],
    });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.next_curriculum.mutation_failed",
      fields: { errorName: errorName(error), ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "next_curriculum_mutation_failed" }, { status: 500 });
  }
}

/**
 * E1 (next-version-local/provisional — see
 * docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §22/§26).
 * POST /api/enrolments/:predecessorId/progression — creates a progression
 * successor immediately; the predecessor need not already be completed.
 */
export async function handleProgressionEnrolmentRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  segments: readonly string[],
  authorizationOptions: Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">> = {},
): Promise<Response | null> {
  if (segments.length !== 2 || segments[1] !== "progression") return null;
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const authorization = await authorizeSideEffects(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const bodyValue: unknown = await request.json().catch(() => null);
  if (!isRecord(bodyValue)) return Response.json({ error: "invalid_progression_enrolment_request" }, { status: 400 });
  const predecessorEnrolmentId = segments[0] ?? null;
  const enrolmentId = bodyValue.enrolmentId === undefined ? undefined : stringValue(bodyValue.enrolmentId);
  const curriculumId = stringValue(bodyValue.curriculumId);
  const curriculumVersionId = stringValue(bodyValue.curriculumVersionId);
  const teacherId = bodyValue.teacherId === undefined ? undefined : stringValue(bodyValue.teacherId);
  const revisions = expectedRevisions(bodyValue);
  if (!predecessorEnrolmentId || !curriculumId || !curriculumVersionId || (bodyValue.enrolmentId !== undefined && enrolmentId === null) || (bodyValue.teacherId !== undefined && teacherId === null) || !revisions) {
    return Response.json({ error: "invalid_progression_enrolment_request" }, { status: 400 });
  }

  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.load();
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    const service = new EduTrackService(localRepository, authorization.staffId);
    const input: CreateProgressionEnrolmentInput = {
      curriculumId,
      curriculumVersionId,
      ...(teacherId === null ? {} : { teacherId }),
      ...(enrolmentId === null ? {} : { enrolmentId }),
    };
    const enrolment = service.createProgressionEnrolment(predecessorEnrolmentId, input);
    const currentRevisions = new Map<"enrolments" | "reviews", number>([
      ["enrolments", await repository.readResource("enrolments").then((resource) => resource.revision)],
      ["reviews", await repository.readResource("reviews").then((resource) => resource.revision)],
    ]);
    const existing = before.enrolments.find((item) => item.id === enrolment.id);
    if (existing) {
      return Response.json({
        responses: [
          enrolmentResponse(currentRevisions.get("enrolments") ?? 0, existing),
          reviewsResponse(currentRevisions.get("reviews") ?? 0, []),
        ],
      });
    }
    if (currentRevisions.get("enrolments") !== revisions.get("enrolments") || currentRevisions.get("reviews") !== revisions.get("reviews")) return conflict(currentRevisions);

    const after = localRepository.getSnapshot();
    const created = after.enrolments.find((item) => item.id === enrolment.id);
    if (!created) throw new DomainError("Progression enrolment missing after mutation");
    const activityRecords = after.activityRecords.filter((item) => !before.activityRecords.some((candidate) => candidate.id === item.id));
    const reviews = after.reviews.filter((item) => !before.reviews.some((candidate) => candidate.id === item.id));
    const auditStatements: readonly Tuition360D1Statement[] = [applicationAuditStatement(environment, authorization, progressionAuditEvent(created))];
    const next = await repository.persistProgressionEnrolment({ enrolment: created, reviews, activityRecords, expectedRevisions: revisions }, auditStatements);
    if (next === null) return conflict(new Map([
      ["enrolments", await repository.readResource("enrolments").then((resource) => resource.revision)],
      ["reviews", await repository.readResource("reviews").then((resource) => resource.revision)],
    ]));
    return Response.json({
      responses: [
        enrolmentResponse(next.get("enrolments") ?? 0, created, activityRecords),
        reviewsResponse(next.get("reviews") ?? 0, reviews),
      ],
    });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.progression_enrolment.mutation_failed",
      fields: { errorName: errorName(error), ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "progression_enrolment_mutation_failed" }, { status: 500 });
  }
}
