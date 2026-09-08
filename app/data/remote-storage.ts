import ky, { HTTPError } from "ky";
import {
  extractTuition360Resource,
  isActivityRecord,
  mergeTuition360Resource,
  parseTuition360ResourcePayload,
  TUITION360_RESOURCES,
  type Tuition360ResourcePatchResponse,
  type Tuition360Resource,
  type Tuition360ResourceEnvelope,
} from "./api-contract";
import type { AssessmentSession, Enrolment, LessonSession, ParentDecision, ReportShare, ReportVersion, Review, TakeHomeNote } from "../lib/domain/types";
import { activeEnrolmentsBlockingArchive } from "../lib/domain/curriculum-validation";
import type { EduTrackDatabase, StorageAdapter } from "./storage";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ResourceResponse = Readonly<{
  readonly resource: Tuition360Resource;
  readonly revision: number;
  readonly envelope?: Tuition360ResourceEnvelope;
  readonly patch?: Tuition360ResourcePatchResponse["patch"];
}>;

function parseResourceResponse(resource: Tuition360Resource, value: unknown): ResourceResponse | null {
  if (!isRecord(value)) return null;
  const revision = value.revision;
  const envelope = parseTuition360ResourcePayload(resource, value.payload);
  return typeof revision === "number" && Number.isInteger(revision) && revision >= 0 && envelope
    ? { resource, revision, envelope }
    : null;
}

function isLessonSession(value: unknown): value is LessonSession {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.enrolmentId === "string"
    && typeof value.studentId === "string"
    && typeof value.lessonTemplateId === "string"
    && typeof value.lessonOrder === "number"
    && typeof value.title === "string"
    && ["upcoming", "current", "completed"].includes(value.status as string)
    && (value.scheduledDate === null || typeof value.scheduledDate === "string")
    && (value.conductedAt === null || typeof value.conductedAt === "string")
    && Array.isArray(value.plannedActivitiesSnapshot)
    && value.plannedActivitiesSnapshot.every((item) => typeof item === "string")
    && Array.isArray(value.activitiesConducted)
    && value.activitiesConducted.every((item) => typeof item === "string")
    && typeof value.teacherObservations === "string"
    && (value.resultSummary === null || typeof value.resultSummary === "string")
    && (value.takeHome === null || isRecord(value.takeHome));
}

function isEnrolment(value: unknown): value is Enrolment {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.studentId === "string"
    && typeof value.curriculumVersionId === "string"
    && typeof value.teacherId === "string"
    && (value.startDate === null || typeof value.startDate === "string")
    && (value.expectedCompletionDate === null || typeof value.expectedCompletionDate === "string")
    && (value.completedAt === null || typeof value.completedAt === "string")
    && ["recommended", "parent_accepted", "enrolled", "in_progress", "completed", "cancelled"].includes(value.status as string)
    && typeof value.createdAt === "string"
    && typeof value.updatedAt === "string"
    && (value.sourceScreeningId === undefined || value.sourceScreeningId === null || typeof value.sourceScreeningId === "string")
    && (value.previousEnrolmentId === undefined || value.previousEnrolmentId === null || typeof value.previousEnrolmentId === "string")
    && (value.sourceReviewId === undefined || value.sourceReviewId === null || typeof value.sourceReviewId === "string");
}

function isTakeHomeNote(value: unknown): value is TakeHomeNote {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.studentId === "string"
    && typeof value.enrolmentId === "string"
    && typeof value.lessonSessionId === "string"
    && typeof value.authorStaffId === "string"
    && typeof value.note === "string"
    && typeof value.createdAt === "string"
    && typeof value.updatedAt === "string";
}

function isAssessmentSession(value: unknown): value is AssessmentSession {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.studentId === "string"
    && (value.enrolmentId === null || typeof value.enrolmentId === "string")
    && ["screening", "mid_review", "final_review"].includes(value.kind as string)
    && ["draft", "completed"].includes(value.status as string)
    && typeof value.assessmentVersionId === "string"
    && typeof value.rubricVersionId === "string"
    && typeof value.teacherId === "string"
    && typeof value.observations === "string"
    && Array.isArray(value.criterionResults)
    && (value.overallScore === null || typeof value.overallScore === "number")
    && (value.tierResult === null || typeof value.tierResult === "string")
    && (value.completedAt === null || typeof value.completedAt === "string")
    && (value.draftScores === undefined || Array.isArray(value.draftScores));
}

function isReview(value: unknown): value is Review {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.enrolmentId === "string"
    && typeof value.studentId === "string"
    && ["mid_review", "final_review"].includes(value.kind as string)
    && ["scheduled", "due", "in_progress", "completed"].includes(value.status as string)
    && (value.sessionId === null || typeof value.sessionId === "string")
    && Number.isInteger(value.dueAfterLessonOrder)
    && (value.curriculumVersionId === undefined || typeof value.curriculumVersionId === "string")
    && (value.reviewerId === undefined || typeof value.reviewerId === "string")
    && (value.observations === undefined || typeof value.observations === "string")
    && (value.outcome === undefined || value.outcome === null || ["progressing", "needs_support", "completed"].includes(value.outcome as string))
    && (value.recommendation === undefined || value.recommendation === null || typeof value.recommendation === "string")
    && (value.reportVersionId === undefined || value.reportVersionId === null || typeof value.reportVersionId === "string")
    && (value.revision === undefined || Number.isInteger(value.revision));
}

function isReportVersion(value: unknown): value is ReportVersion {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.studentId === "string"
    && (value.enrolmentId === null || typeof value.enrolmentId === "string")
    && (value.sessionId === null || typeof value.sessionId === "string")
    && ["screening_evaluation", "mid_curriculum_progress", "curriculum_completion"].includes(value.type as string)
    && typeof value.displayType === "string"
    && Number.isInteger(value.versionNumber)
    && ["current", "superseded"].includes(value.status as string)
    && typeof value.publishedAt === "string"
    && typeof value.authorTeacherId === "string"
    && (value.reviewId === undefined || value.reviewId === null || typeof value.reviewId === "string")
    && (value.curriculumVersionId === undefined || value.curriculumVersionId === null || typeof value.curriculumVersionId === "string")
    && (value.overallScore === null || typeof value.overallScore === "number")
    && Array.isArray(value.criterionBreakdown)
    && typeof value.teacherSummary === "string"
    && Array.isArray(value.strengths)
    && Array.isArray(value.developmentAreas);
}

function isReportShare(value: unknown): value is ReportShare {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.reportVersionId === "string"
    && typeof value.guardianId === "string"
    && typeof value.token === "string"
    && typeof value.createdAt === "string"
    && (value.expiresAt === null || typeof value.expiresAt === "string")
    && ["sent", "viewed", "expired", "revoked"].includes(value.status as string)
    && (value.firstViewedAt === null || typeof value.firstViewedAt === "string")
    && (value.lastViewedAt === null || typeof value.lastViewedAt === "string");
}

function isParentDecision(value: unknown): value is ParentDecision {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.reportVersionId === "string"
    && typeof value.guardianId === "string"
    && typeof value.studentId === "string"
    && (value.recommendationCurriculumDefinitionId === null || typeof value.recommendationCurriculumDefinitionId === "string")
    && ["accepted", "discussion_requested"].includes(value.decision as string)
    && typeof value.decidedAt === "string";
}

function isPatchArray<T>(value: unknown, guard: (item: unknown) => item is T): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

function parseResourceCommandResponse(resource: Tuition360Resource, value: unknown): ResourceResponse | null {
  const full = parseResourceResponse(resource, value);
  if (full) return full;
  if (!isRecord(value)) return null;
  const revision = value.revision;
  const patch = value.patch;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 0 || !isRecord(patch)) return null;
  const activityRecords = patch.activityRecords;
  if (!isPatchArray(activityRecords, isActivityRecord)) return null;
  if (resource === "lessons" && isPatchArray(patch.lessonSessions, isLessonSession)) {
    return { resource, revision, patch: { lessonSessions: patch.lessonSessions, activityRecords } };
  }
  if (resource === "enrolments" && isPatchArray(patch.enrolments, isEnrolment)) {
    return { resource, revision, patch: { enrolments: patch.enrolments, activityRecords } };
  }
  if (resource === "assignments" && isPatchArray(patch.takeHomeNotes, isTakeHomeNote)) {
    return { resource, revision, patch: { takeHomeNotes: patch.takeHomeNotes, activityRecords } };
  }
  if (resource === "reviews" && isPatchArray(patch.reviews, isReview) && isPatchArray(patch.assessmentSessions, isAssessmentSession)) {
    return { resource, revision, patch: { reviews: patch.reviews, assessmentSessions: patch.assessmentSessions, activityRecords } };
  }
  if (resource === "reports" && isPatchArray(patch.reportVersions, isReportVersion) && isPatchArray(patch.reportShares, isReportShare) && isPatchArray(patch.parentDecisions, isParentDecision)) {
    return { resource, revision, patch: { reportVersions: patch.reportVersions, reportShares: patch.reportShares, parentDecisions: patch.parentDecisions, activityRecords } };
  }
  return null;
}

function mergeById<T extends { readonly id: string }>(current: readonly T[], changes: readonly T[]): T[] {
  const merged = new Map(current.map((item) => [item.id, item]));
  for (const change of changes) merged.set(change.id, change);
  return [...merged.values()];
}

function mergeResourcePatch(database: EduTrackDatabase, response: ResourceResponse): EduTrackDatabase {
  const patch = response.patch;
  if (!patch) return database;
  const activityRecords = mergeById(database.activityRecords, patch.activityRecords);
  if (response.resource === "lessons") {
    return {
      ...database,
      lessonSessions: mergeById(database.lessonSessions, patch.lessonSessions ?? []),
      activityRecords,
    };
  }
  if (response.resource === "enrolments") {
    return {
      ...database,
      enrolments: mergeById(database.enrolments, patch.enrolments ?? []),
      activityRecords,
    };
  }
  if (response.resource === "assignments") {
    return {
      ...database,
      takeHomeNotes: mergeById(database.takeHomeNotes, patch.takeHomeNotes ?? []),
      activityRecords,
    };
  }
  if (response.resource === "reviews") {
    return {
      ...database,
      reviews: mergeById(database.reviews, patch.reviews ?? []),
      assessmentSessions: mergeById(database.assessmentSessions, patch.assessmentSessions ?? []),
      activityRecords,
    };
  }
  if (response.resource === "reports") {
    return {
      ...database,
      reportVersions: mergeById(database.reportVersions, patch.reportVersions ?? []),
      reportShares: mergeById(database.reportShares, patch.reportShares ?? []),
      parentDecisions: mergeById(database.parentDecisions, patch.parentDecisions ?? []),
      activityRecords,
    };
  }
  return database;
}

function domainPayload(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "activityRecords"));
}

function resourceChanged(before: EduTrackDatabase, after: EduTrackDatabase, resource: Tuition360Resource): boolean {
  const previous = extractTuition360Resource(before, resource);
  const next = extractTuition360Resource(after, resource);
  return JSON.stringify(domainPayload(previous.payload)) !== JSON.stringify(domainPayload(next.payload));
}

type StudentLinkCommand = Readonly<{
  readonly path: string;
  readonly method: "POST" | "DELETE";
  readonly json: unknown;
}>;

type FlushResult = Readonly<{
  readonly primary: ResourceResponse;
  readonly sideEffects?: readonly ResourceResponse[];
  readonly handledResources?: readonly Tuition360Resource[];
}>;

export class RemoteStorageAdapter implements StorageAdapter {
  private database: EduTrackDatabase;
  private readonly revisions = new Map<Tuition360Resource, number>();
  private pendingWrite: Promise<boolean> = Promise.resolve(true);
  private lastError: Error | null = null;

  constructor(private readonly fallback: StorageAdapter) {
    this.database = fallback.load();
    for (const resource of TUITION360_RESOURCES) this.revisions.set(resource, 0);
  }

  load(): EduTrackDatabase {
    return this.database;
  }

  save(database: EduTrackDatabase): Promise<boolean> {
    const previous = this.database;
    this.database = database;
    const changedResources = TUITION360_RESOURCES.filter((resource) => resourceChanged(previous, database, resource));
    this.pendingWrite = this.pendingWrite
      .then(async () => {
        let current = previous;
        const screeningCompletion = changedResources.includes("screenings") && isScreeningCompletion(previous, database);
        const lessonStart = isLessonStart(previous, database);
        const reviewCompletion = changedResources.includes("reviews") && isReviewCompletion(previous, database);
        const orderedResources: Tuition360Resource[] = screeningCompletion
          ? ["screenings", ...changedResources.filter((resource) => resource !== "screenings")]
          : lessonStart
            ? ["lessons", ...changedResources.filter((resource) => resource !== "lessons")]
            : reviewCompletion
              ? ["reviews", ...changedResources.filter((resource) => resource !== "reviews")]
            : changedResources;
        const handled = new Set<Tuition360Resource>();
        for (const resource of orderedResources) {
          if (handled.has(resource)) continue;
          const result = await this.flushResource(current, database, resource);
          const responses = [result.primary, ...(result.sideEffects ?? [])];
          for (const response of responses) {
            current = response.patch ? mergeResourcePatch(current, response) : response.envelope ? mergeTuition360Resource(current, response.envelope) : current;
            this.revisions.set(response.resource, response.revision);
          }
          for (const handledResource of result.handledResources ?? [resource]) handled.add(handledResource);
        }
        this.database = current;
        this.lastError = null;
        return true;
      })
      .catch(async (error: unknown) => {
        const failure = error instanceof Error ? error : new Error("Production resource persistence failed");
        const reconciled = await this.hydrate();
        if (!reconciled) this.database = previous;
        this.lastError = failure;
        return false;
      });
    return this.pendingWrite;
  }

  async hydrate(): Promise<boolean> {
    try {
      const responses = await Promise.all(TUITION360_RESOURCES.map(async (resource) => {
        const value: unknown = await ky.get(`/api/${resource}`).json<unknown>();
        const parsed = parseResourceResponse(resource, value);
        if (!parsed) throw new Error(`Invalid ${resource} resource response`);
        return parsed;
      }));
      let database = this.fallback.load();
      for (const [index, resource] of TUITION360_RESOURCES.entries()) {
        const response = responses[index];
        if (!response || !response.envelope) throw new Error(`Missing ${resource} resource response`);
        this.revisions.set(resource, response.revision);
        database = mergeTuition360Resource(database, response.envelope);
      }
      this.database = database;
      this.lastError = null;
      return true;
    } catch (error: unknown) {
      this.lastError = error instanceof HTTPError
        ? new Error("Production resource request failed")
        : error instanceof Error
          ? error
          : new Error("Production resource request failed");
      return false;
    }
  }

  getLastError(): Error | null {
    return this.lastError;
  }

  private async flushResource(before: EduTrackDatabase, database: EduTrackDatabase, resource: Tuition360Resource): Promise<FlushResult> {
    const expectedRevision = this.revisions.get(resource) ?? 0;
    if (resource === "students") return this.flushStudents(before, database, expectedRevision);
    if (resource === "enrolments") return this.flushEnrolments(before, database, expectedRevision);
    if (resource === "screenings") return this.flushScreenings(before, database, expectedRevision);
    if (resource === "lessons") return this.flushLessons(before, database);
    if (resource === "assignments") return this.flushAssignments(before, database, expectedRevision);
    if (resource === "reviews") return this.flushReviews(before, database);
    if (resource === "reports") return this.flushReportShares(before, database, expectedRevision);
    if (resource === "curricula") return this.flushCurricula(before, database, expectedRevision);
    throw new Error(`Production mutation for ${resource} requires a typed command`);
  }

  /**
   * Curriculum admin has more distinct commands than any other resource, so this
   * checks each in the order a single EduTrackService call could actually produce
   * them — create/amend add a new definition or version; discard removes a draft
   * version (and its templates) outright; publish/archive flip an existing
   * version's status; the rest touch lessonTemplates. Each user action only ever
   * hits exactly one of these per mutate() call.
   */
  private async flushCurricula(before: EduTrackDatabase, after: EduTrackDatabase, expectedRevision: number): Promise<FlushResult> {
    const previousDefinitions = new Map(before.curriculumDefinitions.map((item) => [item.id, item]));
    const newDefinition = after.curriculumDefinitions.find((item) => !previousDefinitions.has(item.id));
    if (newDefinition) {
      const version = after.curriculumVersions.find((item) => item.definitionId === newDefinition.id);
      if (!version) throw new Error("New curriculum has no draft version");
      const body = {
        name: newDefinition.name,
        code: newDefinition.code,
        description: newDefinition.description,
        targetTier: newDefinition.targetTier,
        relatedAssessmentDefinitionId: newDefinition.relatedAssessmentDefinitionId,
        midReviewLessonNumber: version.midReviewLessonNumber,
        expectedDurationWeeks: version.expectedDurationWeeks,
        finalReviewRequirements: version.finalReviewRequirements,
      };
      return { primary: await this.flushCommand("/api/curricula", "POST", body, "curricula", expectedRevision) };
    }

    const previousVersions = new Map(before.curriculumVersions.map((item) => [item.id, item]));
    const newVersion = after.curriculumVersions.find((item) => !previousVersions.has(item.id));
    if (newVersion) {
      return { primary: await this.flushCommand(`/api/curricula/${newVersion.definitionId}/amend`, "POST", {}, "curricula", expectedRevision) };
    }

    const afterVersionIds = new Set(after.curriculumVersions.map((item) => item.id));
    const discardedVersion = before.curriculumVersions.find((item) => !afterVersionIds.has(item.id));
    if (discardedVersion) {
      return { primary: await this.flushCommand(`/api/curricula/${discardedVersion.id}`, "DELETE", {}, "curricula", expectedRevision) };
    }

    const publishedVersion = after.curriculumVersions.find((item) => previousVersions.get(item.id)?.status === "draft" && item.status === "published");
    if (publishedVersion) {
      return { primary: await this.flushCommand(`/api/curricula/${publishedVersion.id}/publish`, "POST", {}, "curricula", expectedRevision) };
    }

    const archivedVersion = after.curriculumVersions.find((item) => previousVersions.get(item.id)?.status === "published" && item.status === "archived");
    if (archivedVersion) {
      // The local optimistic call only reaches this diff if it already succeeded, and
      // `archiveCurriculumVersion` only succeeds despite active enrolments when `force`
      // was passed — so re-evaluating the same shared predicate the domain method used
      // against `before` tells us, without a side channel, whether force needs to be
      // replayed against the server (which independently re-checks the same invariant).
      const activeEnrolments = activeEnrolmentsBlockingArchive(before.enrolments, archivedVersion.id);
      const body = activeEnrolments.length > 0 ? { force: true } : {};
      return { primary: await this.flushCommand(`/api/curricula/${archivedVersion.id}/archive`, "POST", body, "curricula", expectedRevision) };
    }

    const changedVersionFields = after.curriculumVersions.find((item) => {
      const previous = previousVersions.get(item.id);
      return previous && previous.status === "draft" && item.status === "draft"
        && (previous.midReviewLessonNumber !== item.midReviewLessonNumber
          || previous.expectedDurationWeeks !== item.expectedDurationWeeks
          || previous.finalReviewRequirements !== item.finalReviewRequirements);
    });
    if (changedVersionFields) {
      const body = {
        midReviewLessonNumber: changedVersionFields.midReviewLessonNumber,
        expectedDurationWeeks: changedVersionFields.expectedDurationWeeks,
        finalReviewRequirements: changedVersionFields.finalReviewRequirements,
      };
      return { primary: await this.flushCommand(`/api/curricula/${changedVersionFields.id}`, "PATCH", body, "curricula", expectedRevision) };
    }

    const previousTemplates = new Map(before.lessonTemplates.map((item) => [item.id, item]));
    const newTemplate = after.lessonTemplates.find((item) => !previousTemplates.has(item.id));
    if (newTemplate) {
      const body = { title: newTemplate.title, overview: newTemplate.overview, objectives: newTemplate.objectives, plannedActivities: newTemplate.plannedActivities };
      return { primary: await this.flushCommand(`/api/curricula/${newTemplate.curriculumVersionId}/lessons`, "POST", body, "curricula", expectedRevision) };
    }

    const afterTemplateIds = new Set(after.lessonTemplates.map((item) => item.id));
    const removedTemplate = before.lessonTemplates.find((item) => !afterTemplateIds.has(item.id));
    if (removedTemplate) {
      return { primary: await this.flushCommand(`/api/curricula/lessons/${removedTemplate.id}`, "DELETE", {}, "curricula", expectedRevision) };
    }

    const changedTemplate = after.lessonTemplates.find((item) => {
      const previous = previousTemplates.get(item.id);
      return previous
        && (previous.title !== item.title
          || previous.overview !== item.overview
          || JSON.stringify(previous.objectives) !== JSON.stringify(item.objectives)
          || JSON.stringify(previous.plannedActivities) !== JSON.stringify(item.plannedActivities));
    });
    if (changedTemplate) {
      const body = { title: changedTemplate.title, overview: changedTemplate.overview, objectives: changedTemplate.objectives, plannedActivities: changedTemplate.plannedActivities };
      return { primary: await this.flushCommand(`/api/curricula/lessons/${changedTemplate.id}`, "PATCH", body, "curricula", expectedRevision) };
    }

    const reorderedTemplate = after.lessonTemplates.find((item) => previousTemplates.get(item.id)?.order !== item.order);
    if (reorderedTemplate) {
      const orderedTemplateIds = after.lessonTemplates
        .filter((item) => item.curriculumVersionId === reorderedTemplate.curriculumVersionId)
        .sort((left, right) => left.order - right.order)
        .map((item) => item.id);
      return { primary: await this.flushCommand(`/api/curricula/${reorderedTemplate.curriculumVersionId}/lessons/reorder`, "POST", { orderedTemplateIds }, "curricula", expectedRevision) };
    }

    throw new Error("Curricula resource changed without a supported domain mutation");
  }

  private async flushReportShares(before: EduTrackDatabase, after: EduTrackDatabase, expectedRevision: number): Promise<FlushResult> {
    const previousShares = new Map(before.reportShares.map((share) => [share.id, share]));
    const newShare = after.reportShares.find((share) => !previousShares.has(share.id));
    if (!newShare) {
      // No new share row: the only other supported mutation is a standalone revoke, which
      // flips exactly one existing share to `revoked` without issuing a replacement.
      const revokedOnly = after.reportShares.find((share) => {
        const previous = previousShares.get(share.id);
        return previous !== undefined && previous.status !== "revoked" && share.status === "revoked";
      });
      if (!revokedOnly) throw new Error("Reports resource changed without a supported domain mutation");
      return {
        primary: await this.flushCommand(
          `/api/reports/${revokedOnly.reportVersionId}/shares/${revokedOnly.id}/revoke`,
          "POST",
          {},
          "reports",
          expectedRevision,
        ),
      };
    }
    // A create-only mutation adds one share. A "resend" (revoke-and-replace) adds one share
    // *and* flips an existing share for the same guardian/report to revoked in the same
    // transform — that combination is what distinguishes the two client-side calls.
    const revokedSibling = after.reportShares.find((share) => {
      const previous = previousShares.get(share.id);
      return previous !== undefined
        && previous.status !== "revoked"
        && share.status === "revoked"
        && share.reportVersionId === newShare.reportVersionId
        && share.guardianId === newShare.guardianId;
    });
    const path = revokedSibling
      ? `/api/reports/${newShare.reportVersionId}/shares/${revokedSibling.id}/resend`
      : `/api/reports/${newShare.reportVersionId}/share`;
    // `newShare.id` is forwarded only so the client can look the persisted entity back up
    // by id once acknowledged (see EduTrackService.createReportShare/revokeAndReplaceReportShare)
    // — an id is not a secret. `newShare.token` is deliberately never sent: the server always
    // mints its own token via randomToken() and returns it in the response; the locally built
    // token here exists only to satisfy the demo-mode (synchronous) storage path and is
    // discarded once this production round trip completes.
    const body = revokedSibling
      ? { nextShareId: newShare.id }
      : { guardianId: newShare.guardianId, shareId: newShare.id };
    return { primary: await this.flushCommand(path, "POST", body, "reports", expectedRevision) };
  }

  private async flushReviews(before: EduTrackDatabase, after: EduTrackDatabase): Promise<FlushResult> {
    const previousReviews = new Map(before.reviews.map((review) => [review.id, review]));
    const changedReview = after.reviews.find((review) => JSON.stringify(previousReviews.get(review.id)) !== JSON.stringify(review));
    if (!changedReview) throw new Error("Review resource changed without a supported domain mutation");
    const previousReview = previousReviews.get(changedReview.id);
    if (!previousReview) throw new Error("Review creation requires an explicit review command");
    const session = changedReview.sessionId
      ? after.assessmentSessions.find((item) => item.id === changedReview.sessionId && item.kind === changedReview.kind)
      : null;
    if (!session) throw new Error("Review mutation has no pinned assessment session");
    const scores = session.draftScores?.map((score) => score === null ? "" : String(score))
      ?? session.criterionResults.map((result) => String(result.score));
    const review = {
      scores,
      observations: changedReview.observations ?? session.observations,
      outcome: changedReview.outcome ?? null,
      recommendation: changedReview.recommendation ?? null,
    };
    const complete = changedReview.status === "completed" && previousReview.status !== "completed";
    const final = changedReview.kind === "final_review";
    const enrolmentChanged = final && after.enrolments.some((enrolment) => JSON.stringify(before.enrolments.find((item) => item.id === enrolment.id)) !== JSON.stringify(enrolment) && enrolment.id === changedReview.enrolmentId);
    const resources: Tuition360Resource[] = ["reviews"];
    if (complete) resources.push("reports");
    if (enrolmentChanged) resources.push("enrolments");
    const expectedRevisions = Object.fromEntries(resources.map((item) => [item, this.revisions.get(item) ?? 0]));
    if (complete) {
      const responses = await this.flushCommandMulti(
        `/api/reviews/${changedReview.id}/complete`,
        "POST",
        { revision: previousReview.revision ?? 1, review, expectedRevisions },
        resources,
      );
      const primary = responses[0];
      if (!primary) throw new Error("Review completion returned no primary response");
      return { primary, sideEffects: responses.slice(1), handledResources: resources };
    }
    const path = changedReview.status === "in_progress" && previousReview.status !== "in_progress"
      ? `/api/reviews/${changedReview.id}/start`
      : `/api/reviews/${changedReview.id}`;
    const method = path.endsWith("/start") ? "POST" : "PATCH";
    const body = path.endsWith("/start")
      ? { revision: previousReview.revision ?? 1, expectedRevisions }
      : { revision: previousReview.revision ?? 1, review, expectedRevisions };
    const responses = await this.flushCommandMulti(path, method, body, ["reviews"], ["reviews"]);
    const primary = responses[0];
    if (!primary) throw new Error("Review mutation returned no primary response");
    return { primary, handledResources: ["reviews"] };
  }

  private async flushStudents(before: EduTrackDatabase, after: EduTrackDatabase, expectedRevision: number): Promise<FlushResult> {
    const previousStudents = new Map(before.students.map((student) => [student.id, student]));
    const nextStudent = after.students.find((student) => !previousStudents.has(student.id));
    if (nextStudent) return { primary: await this.flushCommand("/api/students", "POST", { student: studentCreatePayload(nextStudent) }, "students", expectedRevision) };
    const changedStudent = after.students.find((student) => JSON.stringify(previousStudents.get(student.id)) !== JSON.stringify(student));
    if (changedStudent) return { primary: await this.flushCommand(`/api/students/${changedStudent.id}`, "PATCH", { student: studentUpdatePayload(changedStudent) }, "students", expectedRevision) };

    const previousGuardians = new Map(before.guardians.map((guardian) => [guardian.id, guardian]));
    const nextGuardian = after.guardians.find((guardian) => !previousGuardians.has(guardian.id));
    if (nextGuardian) {
      const link = after.studentGuardians.find((item) => item.guardianId === nextGuardian.id);
      if (!link) throw new Error("New guardian is not linked to a student");
      return { primary: await this.flushCommand(`/api/students/${link.studentId}/guardians`, "POST", { guardian: guardianCreatePayload(nextGuardian, link.isPrimary) }, "students", expectedRevision) };
    }
    const changedGuardian = after.guardians.find((guardian) => JSON.stringify(previousGuardians.get(guardian.id)) !== JSON.stringify(guardian));
    if (changedGuardian) {
      const link = after.studentGuardians.find((item) => item.guardianId === changedGuardian.id);
      const studentId = link?.studentId;
      if (!studentId) throw new Error("Updated guardian is not linked to a student");
      return { primary: await this.flushCommand(`/api/students/${studentId}/guardians/${changedGuardian.id}`, "PATCH", { guardian: guardianUpdatePayload(changedGuardian) }, "students", expectedRevision) };
    }

    const previousLinks = new Map(before.studentGuardians.map((link) => [`${link.studentId}:${link.guardianId}`, link]));
    const nextLink = after.studentGuardians.find((link) => !previousLinks.has(`${link.studentId}:${link.guardianId}`));
    if (nextLink) return { primary: await this.flushCommand(`/api/students/${nextLink.studentId}/guardians/${nextLink.guardianId}`, "POST", { isPrimary: nextLink.isPrimary }, "students", expectedRevision) };
    const changedLinks: StudentLinkCommand[] = after.studentGuardians
      .filter((link) => JSON.stringify(previousLinks.get(`${link.studentId}:${link.guardianId}`)) !== JSON.stringify(link))
      .map((link): StudentLinkCommand => ({
        path: `/api/students/${link.studentId}/guardians/${link.guardianId}`,
        method: "POST",
        json: { isPrimary: link.isPrimary },
      }));
    const removedLink = before.studentGuardians.find((link) => !after.studentGuardians.some((candidate) => candidate.studentId === link.studentId && candidate.guardianId === link.guardianId));
    if (removedLink) return { primary: await this.flushCommand(`/api/students/${removedLink.studentId}/guardians/${removedLink.guardianId}`, "DELETE", undefined, "students", expectedRevision) };
    const promotedLink = changedLinks.find((link) => isRecord(link.json) && link.json.isPrimary === true);
    if (promotedLink) return { primary: await this.flushCommand(promotedLink.path, promotedLink.method, promotedLink.json, "students", expectedRevision) };
    const changedLink = changedLinks[0];
    if (changedLink) return { primary: await this.flushCommand(changedLink.path, changedLink.method, changedLink.json, "students", expectedRevision) };
    throw new Error("Student resource changed without a supported domain mutation");
  }

  private async flushEnrolments(before: EduTrackDatabase, after: EduTrackDatabase, expectedRevision: number): Promise<FlushResult> {
    const previousEnrolments = new Map(before.enrolments.map((enrolment) => [enrolment.id, enrolment]));
    const nextEnrolment = after.enrolments.find((enrolment) => !previousEnrolments.has(enrolment.id));
    if (nextEnrolment) {
      const version = after.curriculumVersions.find((item) => item.id === nextEnrolment.curriculumVersionId);
      if (!version) throw new Error("New enrolment has no curriculum version");
      if (nextEnrolment.previousEnrolmentId && nextEnrolment.sourceReviewId) {
        const expectedRevisions = {
          enrolments: this.revisions.get("enrolments") ?? 0,
          reviews: this.revisions.get("reviews") ?? 0,
        };
        // Creating a next enrolment also scaffolds its mid/final review rows
        // server-side (see scaffoldReviewsForEnrolment) — a real resource
        // change with real server-assigned ids, so it must come back as its
        // own resource in the response rather than being inferred from the
        // client's own (differently-id'd) optimistic local computation.
        const responses = await this.flushCommandMulti(
          `/api/enrolments/${nextEnrolment.previousEnrolmentId}/next`,
          "POST",
          {
            studentId: nextEnrolment.studentId,
            enrolmentId: nextEnrolment.id,
            sourceReviewId: nextEnrolment.sourceReviewId,
            curriculumId: version.definitionId,
            curriculumVersionId: nextEnrolment.curriculumVersionId,
            teacherId: nextEnrolment.teacherId,
            expectedRevisions,
          },
          ["enrolments", "reviews"],
        );
        return { primary: responses[0], sideEffects: responses.slice(1), handledResources: ["enrolments", "reviews"] };
      }
      return { primary: await this.flushCommand("/api/enrolments", "POST", { enrolment: { studentId: nextEnrolment.studentId, curriculumId: version.definitionId, curriculumVersionId: nextEnrolment.curriculumVersionId, teacherId: nextEnrolment.teacherId, startDate: nextEnrolment.startDate } }, "enrolments", expectedRevision) };
    }
    const changedEnrolment = after.enrolments.find((enrolment) => JSON.stringify(previousEnrolments.get(enrolment.id)) !== JSON.stringify(enrolment));
    if (changedEnrolment) {
      const previous = previousEnrolments.get(changedEnrolment.id);
      const decision = changedEnrolment.sourceScreeningId && previous?.status !== changedEnrolment.status
        ? changedEnrolment.status === "parent_accepted" ? "accepted" : changedEnrolment.status === "cancelled" ? "declined" : changedEnrolment.status === "recommended" ? "pending" : null
        : null;
      if (changedEnrolment.sourceScreeningId && decision) {
        return { primary: await this.flushCommand(`/api/screenings/${changedEnrolment.sourceScreeningId}/decision`, "POST", { decision }, "enrolments", expectedRevision) };
      }
      return { primary: await this.flushCommand(`/api/enrolments/${changedEnrolment.id}`, "PATCH", { enrolment: { status: changedEnrolment.status, startDate: changedEnrolment.startDate, expectedCompletionDate: changedEnrolment.expectedCompletionDate } }, "enrolments", expectedRevision) };
    }
    throw new Error("Enrolment resource changed without a supported domain mutation");
  }

  private async flushScreenings(before: EduTrackDatabase, after: EduTrackDatabase, expectedRevision: number): Promise<FlushResult> {
    const previousSessions = new Map(before.assessmentSessions.filter((session) => session.kind === "screening").map((session) => [session.id, session]));
    const nextSession = after.assessmentSessions.find((session) => session.kind === "screening" && !previousSessions.has(session.id));
    if (nextSession) return { primary: await this.flushCommand("/api/screenings", "POST", { screening: { studentId: nextSession.studentId, id: nextSession.id } }, "screenings", expectedRevision) };
    const changedSession = after.assessmentSessions.find((session) => session.kind === "screening" && JSON.stringify(previousSessions.get(session.id)) !== JSON.stringify(session));
    if (!changedSession) throw new Error("Screening resource changed without a supported domain mutation");
    const assessment = after.assessmentVersions.find((version) => version.id === changedSession.assessmentVersionId);
    if (!assessment) throw new Error("Screening has no pinned assessment version");
    const scores = assessment.criteria.map((criterion) => {
      const result = changedSession.criterionResults.find((item) => item.criterionId === criterion.id);
      return result ? String(result.score) : "";
    });
    if (changedSession.status === "completed") {
      const revisionResources: readonly Tuition360Resource[] = ["screenings", "students", "enrolments", "reports"];
      const expectedRevisions = Object.fromEntries(revisionResources.map((item) => [item, this.revisions.get(item) ?? 0]));
      const result = await this.flushCommandMulti(`/api/screenings/${changedSession.id}/complete`, "POST", { screening: { scores, observations: changedSession.observations }, expectedRevisions }, revisionResources);
      return { primary: result[0], sideEffects: result.slice(1), handledResources: ["screenings", "students", "enrolments", "reports"] };
    }
    return { primary: await this.flushCommand(`/api/screenings/${changedSession.id}`, "PATCH", { screening: { scores, observations: changedSession.observations } }, "screenings", expectedRevision) };
  }

  private async flushLessons(before: EduTrackDatabase, after: EduTrackDatabase): Promise<FlushResult> {
    const expectedRevisions = Object.fromEntries(
      (["lessons", "enrolments"] as const).map((resource) => [resource, this.revisions.get(resource) ?? 0]),
    );
    if (isLessonStart(before, after)) {
      const enrolment = after.enrolments.find((item) => item.status === "in_progress" && ["parent_accepted", "enrolled"].includes(before.enrolments.find((previous) => previous.id === item.id)?.status ?? ""));
      if (!enrolment) throw new Error("Lesson start has no transitioned enrolment");
      // startEnrolment() can also backfill review scaffolding (see
      // scaffoldReviewsForEnrolment in edu-track-service.ts) for an enrolment
      // that reached delivery without any -- almost always a no-op patch, but
      // "reviews" must still come back as its own resource with real,
      // server-assigned ids rather than being inferred from this client's own
      // (differently-id'd) optimistic local computation.
      const responses = await this.flushCommandMulti(
        "/api/lessons/start",
        "POST",
        { enrolmentId: enrolment.id, expectedRevisions },
        ["lessons", "enrolments", "reviews"],
      );
      const primary = responses[0];
      if (!primary) throw new Error("Lesson start returned no primary response");
      return { primary, sideEffects: responses.slice(1), handledResources: ["lessons", "enrolments", "reviews"] };
    }
    const previousSessions = new Map(before.lessonSessions.map((session) => [session.id, session]));
    const changedSession = after.lessonSessions.find((session) => JSON.stringify(previousSessions.get(session.id)) !== JSON.stringify(session));
    if (!changedSession) throw new Error("Lesson resource changed without a supported domain mutation");
    if (changedSession.status !== "completed") {
      const responses = await this.flushCommandMulti(
        "/api/lessons/" + changedSession.id,
        "PATCH",
        {
          lesson: {
            activitiesConducted: changedSession.activitiesConducted,
            teacherObservations: changedSession.teacherObservations,
            resultSummary: changedSession.resultSummary,
          },
          expectedRevisions,
        },
        ["lessons"],
        ["lessons"],
      );
      const primary = responses[0];
      if (!primary) throw new Error("Lesson progress update returned no primary response");
      return { primary, handledResources: ["lessons"] };
    }
    const responses = await this.flushCommandMulti(
      "/api/lessons/" + changedSession.id + "/complete",
      "POST",
      {
        lesson: {
          activitiesConducted: changedSession.activitiesConducted,
          teacherObservations: changedSession.teacherObservations,
          resultSummary: changedSession.resultSummary,
        },
        expectedRevisions,
      },
      ["lessons", "enrolments"],
      ["lessons"],
    );
    const primary = responses[0];
    if (!primary) throw new Error("Lesson completion returned no primary response");
    return { primary, sideEffects: responses.slice(1), handledResources: ["lessons", "enrolments"] };
  }

  private async flushAssignments(before: EduTrackDatabase, after: EduTrackDatabase, expectedRevision: number): Promise<FlushResult> {
    const previous = new Map(before.takeHomeNotes.map((note) => [note.id, note]));
    const nextNote = after.takeHomeNotes.find((note) => !previous.has(note.id));
    if (nextNote) {
      return {
        primary: await this.flushCommand(
          "/api/take-home-notes",
          "POST",
          { note: { lessonSessionId: nextNote.lessonSessionId, note: nextNote.note } },
          "assignments",
          expectedRevision,
        ),
      };
    }
    const changedNote = after.takeHomeNotes.find((note) => JSON.stringify(previous.get(note.id)) !== JSON.stringify(note));
    if (!changedNote) throw new Error("Take-home note resource changed without a supported domain mutation");
    return {
      primary: await this.flushCommand(
        `/api/take-home-notes/${changedNote.id}`,
        "PATCH",
        { note: { note: changedNote.note } },
        "assignments",
        expectedRevision,
      ),
    };
  }

  private async flushCommand(path: string, method: "POST" | "PATCH" | "DELETE", json: unknown, resource: Tuition360Resource, expectedRevision: number): Promise<ResourceResponse> {
    const commandBody = isRecord(json) ? { ...json, expectedRevision } : { expectedRevision };
    const value: unknown = await ky(path, { method, json: commandBody }).json<unknown>();
    const parsed = parseResourceCommandResponse(resource, value);
    if (!parsed || (!parsed.envelope && !parsed.patch)) throw new Error(`Invalid ${resource} command response`);
    this.revisions.set(resource, parsed.revision);
    this.lastError = null;
    return parsed;
  }

  private async flushCommandMulti(path: string, method: "POST" | "PATCH" | "DELETE", json: unknown, resources: readonly Tuition360Resource[], requiredResources: readonly Tuition360Resource[] = resources): Promise<ResourceResponse[]> {
    const commandBody = isRecord(json)
      ? json.expectedRevisions === undefined ? { ...json, expectedRevision: this.revisions.get(resources[0] ?? "screenings") ?? 0 } : json
      : { expectedRevision: this.revisions.get(resources[0] ?? "screenings") ?? 0 };
    const value: unknown = await ky(path, { method, json: commandBody }).json<unknown>();
    if (!isRecord(value) || !Array.isArray(value.responses)) throw new Error("Invalid multi-resource command response");
    const responseList: unknown[] = value.responses;
    const responses = resources.flatMap((resource) => {
      const response = responseList.find((item) => isRecord(item) && item.resource === resource);
      const parsed = response === undefined ? null : parseResourceCommandResponse(resource, response);
      return parsed ? [parsed] : [];
    });
    if (!requiredResources.every((resource) => responses.some((response) => response.resource === resource))) throw new Error("Incomplete multi-resource command response");
    this.lastError = null;
    return responses;
  }
}

function isScreeningCompletion(before: EduTrackDatabase, after: EduTrackDatabase): boolean {
  const previous = new Map(before.assessmentSessions.map((session) => [session.id, session]));
  return after.assessmentSessions.some((session) => session.kind === "screening" && session.status === "completed" && previous.get(session.id)?.status !== "completed");
}

function isLessonStart(before: EduTrackDatabase, after: EduTrackDatabase): boolean {
  return after.enrolments.some((enrolment) => enrolment.status === "in_progress" && ["parent_accepted", "enrolled"].includes(before.enrolments.find((previous) => previous.id === enrolment.id)?.status ?? ""));
}

function isReviewCompletion(before: EduTrackDatabase, after: EduTrackDatabase): boolean {
  return after.reviews.some((review) => review.status === "completed" && before.reviews.find((previous) => previous.id === review.id)?.status !== "completed");
}

function studentCreatePayload(student: EduTrackDatabase["students"][number]) {
  return { name: student.name, dateOfBirth: student.dateOfBirth, schoolLevel: student.schoolLevel, assignedTeacherId: student.assignedTeacherId, notes: student.notes };
}

function studentUpdatePayload(student: EduTrackDatabase["students"][number]) {
  return { ...studentCreatePayload(student), status: student.status };
}

function guardianCreatePayload(guardian: EduTrackDatabase["guardians"][number], isPrimary: boolean) {
  return { name: guardian.name, relationship: guardian.relationship, email: guardian.email, phone: guardian.phone, isPrimary };
}

function guardianUpdatePayload(guardian: EduTrackDatabase["guardians"][number]) {
  return { name: guardian.name, relationship: guardian.relationship, email: guardian.email, phone: guardian.phone };
}
