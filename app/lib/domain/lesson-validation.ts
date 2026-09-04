import type { LessonSession, LessonSessionStatus } from "./types";

export const LESSON_MUTATION_LIMITS = {
  maxActivities: 20,
  maxActivityLength: 240,
  maxTeacherObservationsLength: 5000,
  maxResultSummaryLength: 2000,
} as const;

export type LessonMutationPayload = Readonly<{
  readonly activitiesConducted: readonly string[];
  readonly teacherObservations: string;
  readonly resultSummary: string | null;
}>;

export function lessonMutationValidationError(input: LessonMutationPayload): string | null {
  if (input.activitiesConducted.length > LESSON_MUTATION_LIMITS.maxActivities) {
    return `A lesson can record at most ${LESSON_MUTATION_LIMITS.maxActivities} conducted activities`;
  }
  if (input.activitiesConducted.some((activity) => activity.length > LESSON_MUTATION_LIMITS.maxActivityLength)) {
    return `Each conducted activity must be ${LESSON_MUTATION_LIMITS.maxActivityLength} characters or fewer`;
  }
  if (input.teacherObservations.length > LESSON_MUTATION_LIMITS.maxTeacherObservationsLength) {
    return `Teacher observations must be ${LESSON_MUTATION_LIMITS.maxTeacherObservationsLength} characters or fewer`;
  }
  if (input.resultSummary !== null && input.resultSummary.length > LESSON_MUTATION_LIMITS.maxResultSummaryLength) {
    return `Lesson result summary must be ${LESSON_MUTATION_LIMITS.maxResultSummaryLength} characters or fewer`;
  }
  return null;
}

function canTransition(from: LessonSessionStatus, to: LessonSessionStatus): boolean {
  if (from === "upcoming") return to === "upcoming" || to === "current";
  if (from === "current") return to === "upcoming" || to === "current" || to === "completed";
  return to === "completed";
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Shared boundary check for service and repository lesson mutations. */
export function lessonSessionTransitionError(previous: LessonSession | null, next: LessonSession): string | null {
  const payloadError = lessonMutationValidationError({
    activitiesConducted: next.activitiesConducted,
    teacherObservations: next.teacherObservations,
    resultSummary: next.resultSummary,
  });
  if (payloadError) return payloadError;
  if (next.status === "completed") {
    if (next.conductedAt === null) return "Completed lessons require a conducted timestamp";
    if (!Number.isFinite(Date.parse(next.conductedAt))) return "Completed lesson timestamp is invalid";
  } else if (next.conductedAt !== null) {
    return "Open lessons cannot have a conducted timestamp";
  }
  if (!previous) return next.status === "completed" ? "New lessons cannot start completed" : null;
  if (previous.studentId !== next.studentId
    || previous.enrolmentId !== next.enrolmentId
    || previous.lessonTemplateId !== next.lessonTemplateId
    || previous.lessonOrder !== next.lessonOrder
    || previous.title !== next.title
    || !sameJson(previous.plannedActivitiesSnapshot, next.plannedActivitiesSnapshot)) {
    return "Lesson identity is immutable";
  }
  if (previous.status === "completed" && !sameJson(previous, next)) return "Completed lesson history is immutable";
  if (previous.status !== next.status && !canTransition(previous.status, next.status)) {
    return "Lesson status transition is invalid";
  }
  return null;
}
