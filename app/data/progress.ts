import type {
  AssessmentSession,
  ActivityRecord,
  CurriculumDefinition,
  CurriculumVersion,
  Enrolment,
  LessonSession,
  PlacementTier,
  ReportVersion,
  Review,
  TakeHomeNote,
} from "../lib/domain/types";
import type { EduTrackDatabase } from "./storage";
import { exactLessonSetReadiness, isReviewEligible, reviewLessonCounts as deriveReviewLessonCounts } from "../lib/domain/lesson-set-integrity";
import { enrolmentStatusLabel, enrolmentStatusTone } from "../lib/domain/status-labels";
import { deriveRelationshipType } from "../services/edu-track-service";

export { enrolmentStatusLabel, enrolmentStatusTone };

export type ProgressJourneyStage =
  | "SCREENING"
  | "ENROLMENT"
  | "LESSON_DELIVERY"
  | "TAKE_HOME_SUPPORT"
  | "CURRICULUM_REVIEW"
  | "COMPLETED";

export type ProgressStepStatus = "completed" | "current" | "upcoming";

export interface LessonsProgress {
  readonly completed: number;
  readonly total: number;
  readonly percent: number;
}

export interface TakeHomeNotesSummary {
  readonly count: number;
}

export interface ProgressJourneyStep {
  readonly key: string;
  readonly label: string;
  readonly status: ProgressStepStatus;
  readonly detail: string;
}

export interface ScreeningBaseline {
  readonly session: AssessmentSession;
  readonly completedAt: string | null;
  readonly overallScore: number | null;
  readonly tierResult: PlacementTier | null;
  readonly recommendationCurriculumVersion: CurriculumVersion | null;
  readonly recommendationCurriculumDefinition: CurriculumDefinition | null;
}

export interface ReviewProgress {
  readonly review: Review;
  readonly session: AssessmentSession | null;
  readonly report: ReportVersion | null;
  /** Whether this specific review's own milestone (mid: dueAfterLessonOrder, final: full completion) has been reached. */
  readonly eligible: boolean;
}

export interface EnrolmentProgress {
  readonly enrolment: Enrolment;
  readonly curriculumDefinition: CurriculumDefinition | null;
  readonly curriculumVersion: CurriculumVersion;
  readonly lessons: readonly LessonSession[];
  readonly takeHomeNotes: readonly TakeHomeNote[];
  readonly reviews: readonly Review[];
  readonly reviewProgress: readonly ReviewProgress[];
  readonly finalReport: ReportVersion | null;
  readonly screening: ScreeningBaseline | null;
  readonly lessonsProgress: LessonsProgress;
  readonly progressPercent: number;
  readonly takeHomeNotesSummary: TakeHomeNotesSummary;
  readonly currentLesson: LessonSession | null;
  readonly nextLesson: LessonSession | null;
  readonly recentLessonActivity: readonly ActivityRecord[];
  readonly readyForReview: boolean;
  /** The earliest not-yet-completed review for this enrolment, if any (sorted by dueAfterLessonOrder). */
  readonly nextPendingReview: ReviewProgress | null;
  readonly journeyStage: ProgressJourneyStage;
  readonly journeySteps: readonly ProgressJourneyStep[];
}

export interface StudentProgress {
  readonly studentId: string;
  readonly screening: ScreeningBaseline | null;
  readonly currentEnrolment: EnrolmentProgress | null;
  readonly pendingEnrolments: readonly EnrolmentProgress[];
  readonly historicalEnrolments: readonly EnrolmentProgress[];
  /**
   * E1 (next-version-local/provisional —
   * docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §17). Every
   * enrolment that is genuinely current right now: independent enrolments in
   * any current-status state, or a progression enrolment once it has
   * actually started (`in_progress`). Unlike `currentEnrolment` (kept
   * unchanged above for existing single-pick consumers), this is never
   * truncated to one — a learner may legitimately have several.
   */
  readonly nowEnrolments: readonly EnrolmentProgress[];
  /**
   * E1: progression successors that exist (created — the approval act) but
   * are not yet start-eligible or have not yet started. Never independent
   * enrolments — independent enrolments go straight to `nowEnrolments` or
   * `historicalEnrolments`, there is no "waiting" state for them.
   */
  readonly nextEnrolments: readonly EnrolmentProgress[];
  readonly recentLessonActivity: readonly ActivityRecord[];
  readonly journeyStage: ProgressJourneyStage;
  readonly journeySteps: readonly ProgressJourneyStep[];
}

export type ProgressIntegrityReason = "lesson_reference" | "take_home_note_reference";

export class ProgressIntegrityError extends Error {
  readonly reason: ProgressIntegrityReason;

  constructor(reason: ProgressIntegrityReason) {
    super(`Progress projection rejected ${reason}`);
    this.name = "ProgressIntegrityError";
    this.reason = reason;
  }
}

export function isCurrentEnrolmentStatus(status: Enrolment["status"]): boolean {
  return status === "parent_accepted"
    || status === "enrolled"
    || status === "in_progress";
}

export function isHistoricalEnrolmentStatus(status: Enrolment["status"]): boolean {
  return status === "completed" || status === "cancelled";
}

function currentStatusRank(status: Enrolment["status"]): number {
  switch (status) {
    case "in_progress": return 4;
    case "enrolled": return 3;
    case "parent_accepted": return 2;
    case "recommended": return 1;
    case "completed":
    case "cancelled": return 0;
  }
}


function compareEnrolments(left: Enrolment, right: Enrolment): number {
  const rankDifference = currentStatusRank(right.status) - currentStatusRank(left.status);
  return rankDifference !== 0 ? rankDifference : right.createdAt.localeCompare(left.createdAt);
}

function compareNewest(left: { readonly completedAt?: string | null; readonly updatedAt?: string }, right: { readonly completedAt?: string | null; readonly updatedAt?: string }): number {
  return (right.completedAt ?? right.updatedAt ?? "").localeCompare(left.completedAt ?? left.updatedAt ?? "");
}

function screeningMatchesEnrolment(session: AssessmentSession, enrolment: Enrolment): boolean {
  return session.studentId === enrolment.studentId
    && session.enrolmentId === null
    && session.kind === "screening"
    && session.status === "completed"
    && session.completedAt !== null
    && session.recommendationCurriculumVersionId === enrolment.curriculumVersionId;
}

export function getRelevantScreeningForEnrolment(db: EduTrackDatabase, enrolment: Enrolment): AssessmentSession | null {
  if (enrolment.sourceScreeningId) {
    return db.assessmentSessions.find((session) =>
      session.id === enrolment.sourceScreeningId
      && screeningMatchesEnrolment(session, enrolment),
    ) ?? null;
  }
  return db.assessmentSessions
    .filter((session) =>
      screeningMatchesEnrolment(session, enrolment)
      && (session.completedAt ?? "") <= enrolment.createdAt,
    )
    .sort(compareNewest)[0] ?? null;
}

function latestCompletedScreeningForStudent(db: EduTrackDatabase, studentId: string): AssessmentSession | null {
  return db.assessmentSessions
    .filter((session) =>
      session.studentId === studentId
      && session.kind === "screening"
      && session.status === "completed"
      && session.completedAt !== null,
    )
    .sort(compareNewest)[0] ?? null;
}

function screeningBaseline(db: EduTrackDatabase, session: AssessmentSession | null): ScreeningBaseline | null {
  if (!session) return null;
  const recommendationVersion = session.recommendationCurriculumVersionId
    ? db.curriculumVersions.find((version) => version.id === session.recommendationCurriculumVersionId) ?? null
    : null;
  return {
    session,
    completedAt: session.completedAt,
    overallScore: session.overallScore,
    tierResult: session.tierResult,
    recommendationCurriculumVersion: recommendationVersion,
    recommendationCurriculumDefinition: recommendationVersion
      ? db.curriculumDefinitions.find((definition) => definition.id === recommendationVersion.definitionId) ?? null
      : null,
  };
}

function recentLessonActivity(db: EduTrackDatabase, studentId: string, lessonIds: ReadonlySet<string>): ActivityRecord[] {
  return db.activityRecords
    .filter((activity) => activity.studentId === studentId && lessonIds.has(activity.entityId ?? "") && (activity.entityType === "lesson_session" || activity.type === "lesson_completed"))
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))
    .slice(0, 5);
}

export function calculateLessonProgress(
  lessons: readonly LessonSession[],
  curriculumVersion: CurriculumVersion,
): number {
  return lessonProgress(lessons, curriculumVersion).percent;
}

export function lessonProgress(
  lessons: readonly LessonSession[],
  curriculumVersion: CurriculumVersion,
): LessonsProgress {
  const completed = lessons.filter((lesson) => lesson.status === "completed").length;
  const total = Math.max(lessons.length, curriculumVersion.lessonTemplateIds.length);
  return {
    completed,
    total,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
  };
}

export function calculateTakeHomeNotesSummary(
  notes: readonly TakeHomeNote[],
): TakeHomeNotesSummary {
  return { count: notes.length };
}

function reviewProgress(db: EduTrackDatabase, enrolment: Enrolment, counts: { readonly completed: number; readonly total: number }): ReviewProgress[] {
  return db.reviews
    .filter((review) => review.enrolmentId === enrolment.id && review.studentId === enrolment.studentId)
    .sort((left, right) => left.dueAfterLessonOrder - right.dueAfterLessonOrder)
    .map((review) => ({
      review,
      session: review.sessionId
        ? db.assessmentSessions.find((session) =>
          session.id === review.sessionId
          && session.studentId === enrolment.studentId
          && session.enrolmentId === enrolment.id
          && session.kind === review.kind
          && session.status === "completed",
        ) ?? null
        : null,
      report: db.reportVersions
        .filter((report) => report.reviewId === review.id && report.studentId === enrolment.studentId && report.enrolmentId === enrolment.id && report.status === "current")
        .sort((left, right) => right.versionNumber - left.versionNumber)[0] ?? null,
      eligible: review.status === "completed" || isReviewEligible(counts, review),
    }));
}

function reviewStep(
  enrolment: Enrolment,
  reviews: readonly ReviewProgress[],
  readyForReview: boolean,
): ProgressJourneyStep {
  const finalReview = reviews.find((item) => item.review.kind === "final_review");
  if (enrolment.status === "completed" || finalReview?.review.status === "completed") {
    return { key: "curriculum-review", label: "Curriculum Review", status: "completed", detail: "Completed" };
  }
  if (finalReview?.review.status === "in_progress") {
    return { key: "curriculum-review", label: "Curriculum Review", status: "current", detail: "In progress" };
  }
  if (readyForReview || reviews.some((item) => item.review.status === "due")) {
    return { key: "curriculum-review", label: "Curriculum Review", status: "current", detail: readyForReview ? "Ready for review" : "Due" };
  }
  if (reviews.length === 0) {
    return { key: "curriculum-review", label: "Curriculum Review", status: "upcoming", detail: "Not recorded yet" };
  }
  const next = reviews.find((item) => item.review.status !== "completed");
  return {
    key: "curriculum-review",
    label: "Curriculum Review",
    status: "upcoming",
    detail: next ? `Due after lesson ${next.review.dueAfterLessonOrder}` : "Completed review history",
  };
}

function journeySteps(
  enrolment: Enrolment,
  screening: ScreeningBaseline | null,
  lessons: LessonsProgress,
  takeHomeNotes: TakeHomeNotesSummary,
  reviews: readonly ReviewProgress[],
  readyForReview: boolean,
): ProgressJourneyStep[] {
  const lessonsComplete = lessons.total > 0 && lessons.completed === lessons.total;
  const lessonStatus: ProgressStepStatus = enrolment.status === "completed" || lessonsComplete
    ? "completed"
    : enrolment.status === "in_progress"
      ? "current"
      : "upcoming";
  const enrolmentStatus: ProgressStepStatus = enrolment.status === "completed"
    ? "completed"
    : isCurrentEnrolmentStatus(enrolment.status)
      ? "current"
      : "upcoming";
  const takeHomeStatus: ProgressStepStatus = takeHomeNotes.count > 0 ? "completed" : "upcoming";
  const steps: ProgressJourneyStep[] = [
    {
      key: "screening",
      label: "Screening",
      status: screening ? "completed" : "upcoming",
      detail: screening ? `Completed · ${screening.overallScore ?? "—"} / 100` : "No completed baseline",
    },
    {
      key: "enrolment",
      label: "Curriculum Enrolment",
      status: enrolmentStatus,
      detail: enrolmentStatusLabel(enrolment.status),
    },
    {
      key: "lesson-delivery",
      label: "Lesson Delivery",
      status: lessonStatus,
      detail: `${lessons.completed} / ${lessons.total} completed · ${lessons.percent}%`,
    },
    {
      key: "take-home-support",
      label: "Take-home Support",
      status: takeHomeStatus,
      detail: takeHomeNotes.count === 0
        ? "Optional support · no notes yet"
        : `${takeHomeNotes.count} note${takeHomeNotes.count === 1 ? "" : "s"} recorded`,
    },
    reviewStep(enrolment, reviews, readyForReview),
  ];
  if (enrolment.status === "completed") {
    steps.push({ key: "completed", label: "Curriculum Complete", status: "completed", detail: "Historical outcome" });
  }
  return steps;
}

export function getEnrolmentProgress(db: EduTrackDatabase, enrolment: Enrolment): EnrolmentProgress {
  const curriculumVersion = db.curriculumVersions.find((version) => version.id === enrolment.curriculumVersionId);
  if (!curriculumVersion) {
    throw new Error(`Curriculum version ${enrolment.curriculumVersionId} missing for enrolment ${enrolment.id}`);
  }
  const curriculumDefinition = db.curriculumDefinitions.find((definition) => definition.id === curriculumVersion.definitionId) ?? null;
  const lessonSet = exactLessonSetReadiness(db, enrolment, curriculumVersion);
  if (!lessonSet.structurallyValid) {
    throw new ProgressIntegrityError("lesson_reference");
  }
  const scopedLessons = lessonSet.lessons;
  const lessonIds = new Set(scopedLessons.map((lesson) => lesson.id));
  const scopedTakeHomeNotes = db.takeHomeNotes
    .filter((note) => note.enrolmentId === enrolment.id && note.studentId === enrolment.studentId)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  if (scopedTakeHomeNotes.some((note) => !lessonIds.has(note.lessonSessionId))) {
    throw new ProgressIntegrityError("take_home_note_reference");
  }
  const lessons = scopedLessons;
  const takeHomeNotes = scopedTakeHomeNotes;
  const reviewCounts = deriveReviewLessonCounts(lessonSet);
  const reviews = reviewProgress(db, enrolment, reviewCounts);
  const finalReport = reviews.find((item) => item.review.kind === "final_review")?.report ?? null;
  const lessonActivity = recentLessonActivity(db, enrolment.studentId, new Set(lessons.map((lesson) => lesson.id)));
  const lessonsProgress = lessonProgress(lessons, curriculumVersion);
  const takeHomeNotesSummary = calculateTakeHomeNotesSummary(takeHomeNotes);
  // Ready once the *next pending review's own* milestone is reached — a mid review only
  // needs its dueAfterLessonOrder lessons done, not the full lesson set. Reviews are sorted
  // ascending by dueAfterLessonOrder, so the first non-completed one is the relevant one.
  const nextPendingReview = reviews.find((item) => item.review.status !== "completed") ?? null;
  const readyForReview = enrolment.status === "in_progress" && (nextPendingReview?.eligible ?? false);
  const screening = screeningBaseline(db, getRelevantScreeningForEnrolment(db, enrolment));
  const currentLesson = lessons.find((lesson) => lesson.status === "current") ?? null;
  const nextLesson = lessons.find((lesson) => lesson.status !== "completed") ?? null;
  const journeyStage: ProgressJourneyStage = enrolment.status === "completed"
    ? "COMPLETED"
    : readyForReview
      ? "CURRICULUM_REVIEW"
      : enrolment.status === "in_progress"
        ? "LESSON_DELIVERY"
        : "ENROLMENT";
  return {
    enrolment,
    curriculumDefinition,
    curriculumVersion,
    lessons,
    takeHomeNotes,
    reviews: reviews.map((item) => item.review),
    reviewProgress: reviews,
    finalReport,
    screening,
    lessonsProgress,
    progressPercent: lessonsProgress.percent,
    takeHomeNotesSummary,
    currentLesson,
    nextLesson,
    recentLessonActivity: lessonActivity,
    readyForReview,
    nextPendingReview,
    journeyStage,
    journeySteps: journeySteps(enrolment, screening, lessonsProgress, takeHomeNotesSummary, reviews, readyForReview),
  };
}

export function getStudentProgress(db: EduTrackDatabase, studentId: string): StudentProgress {
  const details = db.enrolments
    .filter((enrolment) => enrolment.studentId === studentId)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .map((enrolment) => getEnrolmentProgress(db, enrolment));
  const currentEnrolment = details
    .filter((detail) => isCurrentEnrolmentStatus(detail.enrolment.status))
    .sort((left, right) => compareEnrolments(left.enrolment, right.enrolment))[0] ?? null;
  const pendingEnrolments = details
    .filter((detail) => !isHistoricalEnrolmentStatus(detail.enrolment.status) && detail.enrolment.id !== currentEnrolment?.enrolment.id)
    .sort((left, right) => compareEnrolments(left.enrolment, right.enrolment));
  const historicalEnrolments = details.filter((detail) => isHistoricalEnrolmentStatus(detail.enrolment.status));
  // E1 (next-version-local/provisional, §17): derived purely from
  // relationshipType + status + predecessorEnrolmentId, no new stored
  // classification. NOW is never truncated to one; NEXT excludes
  // independent enrolments entirely (they have no "waiting" state).
  const nowEnrolments = details
    .filter((detail) => {
      const relationshipType = deriveRelationshipType(detail.enrolment);
      return isCurrentEnrolmentStatus(detail.enrolment.status)
        && (relationshipType === "independent" || detail.enrolment.status === "in_progress");
    })
    .sort((left, right) => compareEnrolments(left.enrolment, right.enrolment));
  const nextEnrolments = details
    .filter((detail) => deriveRelationshipType(detail.enrolment) === "progression" && !isHistoricalEnrolmentStatus(detail.enrolment.status) && detail.enrolment.status !== "in_progress")
    .sort((left, right) => compareEnrolments(left.enrolment, right.enrolment));
  const historicalScreening = [...historicalEnrolments].reverse().find((detail) => detail.screening)?.screening ?? null;
  const screening = currentEnrolment
    ? currentEnrolment.screening
    : pendingEnrolments[0]?.screening
      ?? historicalScreening
      ?? (details.length === 0 ? screeningBaseline(db, latestCompletedScreeningForStudent(db, studentId)) : null);
  const lessonIds = new Set(details.flatMap((detail) => detail.lessons.map((lesson) => lesson.id)));
  const journeyStage = currentEnrolment?.journeyStage
    ?? pendingEnrolments[0]?.journeyStage
    ?? (historicalEnrolments.some((detail) => detail.enrolment.status === "completed") ? "COMPLETED" : screening ? "ENROLMENT" : "SCREENING");
  const journeySteps = currentEnrolment?.journeySteps
    ?? pendingEnrolments[0]?.journeySteps
    ?? historicalEnrolments[historicalEnrolments.length - 1]?.journeySteps
    ?? [
      { key: "screening", label: "Screening", status: screening ? "completed" : "current", detail: screening ? `Completed · ${screening.overallScore ?? "—"} / 100` : "Not started" },
      { key: "enrolment", label: "Curriculum Enrolment", status: "upcoming", detail: "No enrolment" },
    ];
  return {
    studentId,
    screening,
    currentEnrolment,
    pendingEnrolments,
    historicalEnrolments,
    nowEnrolments,
    nextEnrolments,
    recentLessonActivity: recentLessonActivity(db, studentId, lessonIds),
    journeyStage,
    journeySteps,
  };
}

export function buildStudentProgressIndex(db: EduTrackDatabase): ReadonlyMap<string, StudentProgress> {
  return new Map(db.students.map((student) => [student.id, getStudentProgress(db, student.id)]));
}
