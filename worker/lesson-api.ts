import {
  type Tuition360Resource,
} from "../app/data/api-contract";
import { MemoryStorageAdapter } from "../app/data/storage";
import { EduTrackRepository } from "../app/data/repository";
import { EduTrackService, DomainError, type LessonCompletionInput, type LessonProgressInput } from "../app/services/edu-track-service";
import {
  createApplicationRuntimeLogger,
  type ApplicationAuditEvent,
} from "@zeren/reusable-auth/integration";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";
import { authorizeTuition360Request, type Tuition360AuthEnvironment, type Tuition360AuthorizedRequest } from "./integration/access-control/route-guard";
import { applicationAuditStatement } from "./t1-api";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { InvalidDomainTransitionError } from "./domain-validation";
import type { ActivityRecord, Enrolment, LessonSession, Review } from "../app/lib/domain/types";
import { lessonMutationValidationError } from "../app/lib/domain/lesson-validation";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function stringArray(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
}

function requestRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function expectedRevisions(body: JsonRecord | null): ReadonlyMap<Tuition360Resource, number> | null {
  if (!isRecord(body?.expectedRevisions)) return null;
  const lessons = body.expectedRevisions.lessons;
  const enrolments = body.expectedRevisions.enrolments;
  if (typeof lessons !== "number" || !Number.isInteger(lessons) || lessons < 0) return null;
  if (typeof enrolments !== "number" || !Number.isInteger(enrolments) || enrolments < 0) return null;
  return new Map<Tuition360Resource, number>([
    ["lessons", lessons],
    ["enrolments", enrolments],
  ]);
}

function lessonInput(value: unknown): LessonCompletionInput | null {
  if (!isRecord(value)) return null;
  const activitiesConducted = stringArray(value.activitiesConducted);
  const teacherObservations = stringValue(value.teacherObservations);
  const resultSummary = value.resultSummary === undefined || value.resultSummary === null
    ? null
    : stringValue(value.resultSummary);
  if (!activitiesConducted || teacherObservations === null || resultSummary === null && value.resultSummary !== undefined && value.resultSummary !== null) return null;
  if (lessonMutationValidationError({ activitiesConducted, teacherObservations, resultSummary })) return null;
  return {
    activitiesConducted,
    teacherObservations,
    resultSummary,
    issueTakeHome: value.issueTakeHome === true,
  };
}

function lessonProgressInput(value: unknown): LessonProgressInput | null {
  if (!isRecord(value)) return null;
  const activitiesConducted = stringArray(value.activitiesConducted);
  const teacherObservations = stringValue(value.teacherObservations);
  const resultSummary = value.resultSummary === undefined || value.resultSummary === null
    ? value.resultSummary === null ? null : undefined
    : stringValue(value.resultSummary);
  if (!activitiesConducted || teacherObservations === null || resultSummary === null && value.resultSummary !== undefined && value.resultSummary !== null) return null;
  if (lessonMutationValidationError({ activitiesConducted, teacherObservations, resultSummary: resultSummary ?? null })) return null;
  return { activitiesConducted, teacherObservations, resultSummary };
}

export function lessonMutationPermissions(command: "start" | "complete" | "progress"): readonly string[] {
  return command === "start" ? ["lessons.manage", "enrolments.manage"] : ["lessons.manage"];
}

function summary(value: unknown, id: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) return { id, exists: false };
  const collections = Object.values(value);
  for (const collection of collections) {
    if (!Array.isArray(collection)) continue;
    const entity = collection.find((item) => isRecord(item) && item.id === id);
    if (isRecord(entity)) {
      return {
        id,
        exists: true,
        status: typeof entity.status === "string" ? entity.status : null,
      };
    }
  }
  return { id, exists: false };
}

function conflict(revisions: ReadonlyMap<Tuition360Resource, number>): Response {
  return Response.json({
    error: "resource_conflict",
    revisions: Object.fromEntries(revisions),
  }, { status: 409 });
}

function changedEntities<T extends { readonly id: string }>(before: readonly T[], after: readonly T[]): readonly T[] {
  const previous = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
  return after.filter((item) => previous.get(item.id) !== JSON.stringify(item));
}

function lessonPatchResponse(
  revision: number,
  lessonSessions: readonly LessonSession[],
  activityRecords: readonly ActivityRecord[],
): Readonly<Record<string, unknown>> {
  return { resource: "lessons", revision, patch: { lessonSessions, activityRecords } };
}

function enrolmentPatchResponse(
  revision: number,
  enrolments: readonly Enrolment[],
): Readonly<Record<string, unknown>> {
  return { resource: "enrolments", revision, patch: { enrolments, activityRecords: [] } };
}

function reviewsPatchResponse(
  revision: number,
  reviews: readonly Review[],
): Readonly<Record<string, unknown>> {
  return { resource: "reviews", revision, patch: { reviews, assessmentSessions: [], activityRecords: [] } };
}

async function currentRevisions(database: D1EduTrackRepository): Promise<ReadonlyMap<Tuition360Resource, number>> {
  const resources: readonly Tuition360Resource[] = ["lessons", "enrolments"];
  const entries = await Promise.all(resources.map(async (resource) => [resource, (await database.readResource(resource)).revision] as const));
  return new Map(entries);
}

async function startLesson(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  enrolmentId: string,
  revisions: ReadonlyMap<Tuition360Resource, number>,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.loadLessonCommandSnapshot(enrolmentId);
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    new EduTrackService(localRepository, authorization.staffId).startEnrolment(enrolmentId);
    const after = localRepository.getSnapshot();
    const enrolment = after.enrolments.find((item) => item.id === enrolmentId);
    if (!enrolment) throw new DomainError(`Unknown enrolment: ${enrolmentId}`);
    const beforeEnrolment = before.enrolments.find((item) => item.id === enrolmentId);
    const changedEnrolment = beforeEnrolment && JSON.stringify(beforeEnrolment) !== JSON.stringify(enrolment) ? enrolment : null;
    const changedSessions = changedEntities(before.lessonSessions, after.lessonSessions);
    const changedActivities = changedEntities(before.activityRecords, after.activityRecords);
    // Almost always empty: startEnrolment() only produces new reviews the first
    // time an enrolment reaches delivery without any (see scaffoldReviewsForEnrolment
    // in edu-track-service.ts) -- a backstop for enrolments created outside
    // createEnrolment/createNextEnrolment, e.g. via completeScreening's
    // recommendation path.
    const newReviews = changedEntities(before.reviews, after.reviews);
    if (!changedEnrolment && changedSessions.length === 0 && changedActivities.length === 0 && newReviews.length === 0) {
      const current = await currentRevisions(repository);
      const reviewsRevision = (await repository.readResource("reviews")).revision;
      return Response.json({
        responses: [
          lessonPatchResponse(current.get("lessons") ?? 0, [], []),
          enrolmentPatchResponse(current.get("enrolments") ?? 0, []),
          reviewsPatchResponse(reviewsRevision, []),
        ],
      });
    }
    const audit: ApplicationAuditEvent = {
      action: "LESSON_ENROLMENT_STARTED",
      category: "APPLICATION",
      outcome: "SUCCESS",
      target: { type: "enrolment", id: enrolmentId },
      before: summary(before.enrolments, enrolmentId),
      after: {
        ...summary(after.enrolments, enrolmentId),
        lessonSessionCount: after.lessonSessions.filter((lesson) => lesson.enrolmentId === enrolmentId).length,
      },
    };
    const next = await repository.persistLessonMutation({
      enrolment: changedEnrolment,
      lessonSessions: changedSessions,
      reviews: newReviews,
      activityRecords: changedActivities,
      expectedLessonRevision: revisions.get("lessons") ?? 0,
      expectedEnrolmentRevision: revisions.get("enrolments") ?? 0,
    }, [applicationAuditStatement(environment, authorization, audit)]);
    if (next === null) return conflict(await currentRevisions(repository));
    const reviewsRevision = next.get("reviews") ?? (await repository.readResource("reviews")).revision;
    return Response.json({
      responses: [
        lessonPatchResponse(next.get("lessons") ?? 0, changedSessions, changedActivities),
        enrolmentPatchResponse(next.get("enrolments") ?? 0, changedEnrolment ? [changedEnrolment] : []),
        reviewsPatchResponse(reviewsRevision, newReviews),
      ],
    });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) {
      return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    }
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.lesson.start_failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", lessonCommand: "start", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "lesson_mutation_failed" }, { status: 500 });
  }
}

async function completeLesson(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  lessonSessionId: string,
  input: LessonCompletionInput,
  revisions: ReadonlyMap<Tuition360Resource, number>,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const storedLesson = await repository.getLessonSession(lessonSessionId);
    if (!storedLesson) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    const before = await repository.loadLessonCommandSnapshot(storedLesson.enrolmentId);
    const targetBefore = before.lessonSessions.find((lesson) => lesson.id === lessonSessionId);
    if (!targetBefore) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    new EduTrackService(localRepository, authorization.staffId).completeLesson(lessonSessionId, input);
    const after = localRepository.getSnapshot();
    const changedSessions = changedEntities(before.lessonSessions, after.lessonSessions);
    const changedActivities = changedEntities(before.activityRecords, after.activityRecords);
    const beforeEnrolment = before.enrolments[0];
    const afterEnrolment = after.enrolments[0];
    const changedEnrolment = beforeEnrolment && afterEnrolment && JSON.stringify(beforeEnrolment) !== JSON.stringify(afterEnrolment)
      ? afterEnrolment
      : null;
    if (changedSessions.length === 0 && changedActivities.length === 0 && !changedEnrolment) {
      const current = await currentRevisions(repository);
      return Response.json({
        responses: [
          lessonPatchResponse(current.get("lessons") ?? 0, [], []),
          enrolmentPatchResponse(current.get("enrolments") ?? 0, []),
        ],
      });
    }
    const audit: ApplicationAuditEvent = {
      action: "LESSON_COMPLETED",
      category: "APPLICATION",
      outcome: "SUCCESS",
      target: { type: "lesson_session", id: lessonSessionId },
      before: summary(before.lessonSessions, lessonSessionId),
      after: summary(after.lessonSessions, lessonSessionId),
    };
    const next = await repository.persistLessonMutation({
      enrolment: changedEnrolment,
      lessonSessions: changedSessions,
      reviews: [],
      activityRecords: changedActivities,
      expectedLessonRevision: revisions.get("lessons") ?? 0,
      expectedEnrolmentRevision: revisions.get("enrolments") ?? 0,
    }, [applicationAuditStatement(environment, authorization, audit)]);
    if (next === null) return conflict(await currentRevisions(repository));
    const responses = [
      lessonPatchResponse(next.get("lessons") ?? 0, changedSessions, changedActivities),
      ...(changedEnrolment ? [enrolmentPatchResponse(next.get("enrolments") ?? 0, [changedEnrolment])] : []),
    ];
    return Response.json({ responses });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) {
      return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    }
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.lesson.completion_failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", lessonCommand: "complete", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "lesson_mutation_failed" }, { status: 500 });
  }
}

async function saveLessonProgress(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  lessonSessionId: string,
  input: LessonProgressInput,
  revisions: ReadonlyMap<Tuition360Resource, number>,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const storedLesson = await repository.getLessonSession(lessonSessionId);
    if (!storedLesson) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    const before = await repository.loadLessonCommandSnapshot(storedLesson.enrolmentId);
    if (!before.lessonSessions.some((lesson) => lesson.id === lessonSessionId)) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    new EduTrackService(localRepository, authorization.staffId).saveLessonProgress(lessonSessionId, input);
    const after = localRepository.getSnapshot();
    const changedSessions = changedEntities(before.lessonSessions, after.lessonSessions);
    const changedActivities = changedEntities(before.activityRecords, after.activityRecords);
    if (changedSessions.length === 0 && changedActivities.length === 0) {
      const current = await currentRevisions(repository);
      return Response.json({ responses: [lessonPatchResponse(current.get("lessons") ?? 0, [], [])] });
    }
    const target = after.lessonSessions.find((lesson) => lesson.id === lessonSessionId);
    if (!target) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    const audit: ApplicationAuditEvent = {
      action: "LESSON_UPDATED",
      category: "APPLICATION",
      outcome: "SUCCESS",
      target: { type: "lesson_session", id: lessonSessionId },
      before: summary(before.lessonSessions, lessonSessionId),
      after: {
        ...summary(after.lessonSessions, lessonSessionId),
        enrolmentId: target.enrolmentId,
        lessonTemplateId: target.lessonTemplateId,
      },
    };
    const next = await repository.persistLessonMutation({
      enrolment: null,
      lessonSessions: changedSessions,
      reviews: [],
      activityRecords: changedActivities,
      expectedLessonRevision: revisions.get("lessons") ?? 0,
      expectedEnrolmentRevision: revisions.get("enrolments") ?? 0,
    }, [applicationAuditStatement(environment, authorization, audit)]);
    if (next === null) return conflict(await currentRevisions(repository));
    return Response.json({ responses: [lessonPatchResponse(next.get("lessons") ?? 0, changedSessions, changedActivities)] });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) {
      return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    }
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.lesson.progress_failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", lessonCommand: "progress", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "lesson_mutation_failed" }, { status: 500 });
  }
}

export async function handleLessonRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  segments: readonly string[],
  authorizationOptions: Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">> = {},
): Promise<Response | null> {
  if (request.method === "PUT") return Response.json({ error: "resource_mutation_retired" }, { status: 410, headers: { Allow: "GET, POST, PATCH" } });
  const lessonId = segments[0] ?? null;
  const command = segments[1] ?? null;
  if (request.method === "GET") {
    const authorization = await authorizeTuition360Request(request, environment, "lessons.read", authorizationOptions);
    if (authorization instanceof Response) return authorization;
    if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
    try {
      const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
      if (lessonId && command) return Response.json({ error: "lesson_not_found" }, { status: 404 });
      if (lessonId) {
        const lesson = await repository.getLessonSession(lessonId);
        return lesson ? Response.json({ lesson }) : Response.json({ error: "lesson_not_found" }, { status: 404 });
      }
      const enrolmentId = new URL(request.url).searchParams.get("enrolmentId");
      if (enrolmentId) return Response.json({ lessons: await repository.listLessonSessionsForEnrolment(enrolmentId) });
      return Response.json(await repository.readResource("lessons"));
    } catch (error: unknown) {
      createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.lesson.read_failed", fields: { resource: "lessons", errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
      return Response.json({ error: "lesson_read_failed" }, { status: 500 });
    }
  }
  if (request.method === "PATCH") {
    if (segments.length !== 1 || !lessonId) return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
    const authorization = await authorizeTuition360Request(request, environment, lessonMutationPermissions("progress")[0], { ...authorizationOptions, mutation: true });
    if (authorization instanceof Response) return authorization;
    const body = requestRecord(await request.json().catch(() => null));
    const revisions = expectedRevisions(body);
    const input = lessonProgressInput(body?.lesson);
    return revisions && input ? saveLessonProgress(environment, authorization, lessonId, input, revisions) : Response.json({ error: "invalid_lesson_request" }, { status: 400 });
  }
  if (request.method !== "POST" || (segments.length !== 1 && segments.length !== 2)) return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
  const isStart = segments.length === 1 && lessonId === "start";
  const authorization = await authorizeTuition360Request(request, environment, lessonMutationPermissions(isStart ? "start" : "complete")[0], { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  if (isStart) {
    const enrolmentAuthorization = await authorizeTuition360Request(request, environment, lessonMutationPermissions("start")[1], { ...authorizationOptions, mutation: true });
    if (enrolmentAuthorization instanceof Response) return enrolmentAuthorization;
  }
  const body = requestRecord(await request.json().catch(() => null));
  const revisions = expectedRevisions(body);
  if (!revisions) return Response.json({ error: "invalid_lesson_request" }, { status: 400 });
  if (segments.length === 1 && lessonId === "start") {
    const enrolmentId = stringValue(body?.enrolmentId);
    return enrolmentId ? startLesson(environment, authorization, enrolmentId, revisions) : Response.json({ error: "invalid_lesson_request" }, { status: 400 });
  }
  if (segments.length === 2 && lessonId && command === "complete") {
    const input = lessonInput(body?.lesson);
    return input ? completeLesson(environment, authorization, lessonId, input, revisions) : Response.json({ error: "invalid_lesson_request" }, { status: 400 });
  }
  return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
}
