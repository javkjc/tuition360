import type { CurriculumVersion, Enrolment, LessonSession, ReviewKind } from "./types";
import type { EduTrackDatabase } from "../../data/storage";

export type LessonSetReadiness = {
  readonly valid: boolean;
  readonly structurallyValid: boolean;
  readonly lessons: readonly LessonSession[];
  readonly expectedTotal: number;
  readonly completed: number;
};

export type ReviewLessonCounts = {
  readonly completed: number;
  readonly total: number;
};

/**
 * Lesson counts eligible for review-readiness checks: `total` is only ever
 * the expected lesson count when the session set is structurally exact
 * (matches `LessonSetReadiness.valid`) — an incomplete/misaligned set never
 * reports readiness, regardless of how many sessions happen to be marked
 * completed.
 */
export function reviewLessonCounts(lessonSet: LessonSetReadiness): ReviewLessonCounts {
  return {
    completed: lessonSet.completed,
    total: lessonSet.valid ? lessonSet.expectedTotal : 0,
  };
}

/**
 * Single source of truth for review-readiness: a mid-review is eligible once
 * its own `dueAfterLessonOrder` milestone is reached, a final review only once
 * every lesson is complete. Both `edu-track-service.ts` (authorization) and
 * `progress.ts` (UI readiness) must use this — they previously diverged, with
 * the UI wrongly requiring full completion for mid-review readiness too.
 */
export function isReviewEligible(
  counts: ReviewLessonCounts,
  review: { readonly kind: ReviewKind; readonly dueAfterLessonOrder: number },
): boolean {
  if (counts.total <= 0) return false;
  return review.kind === "final_review"
    ? counts.completed === counts.total
    : counts.completed >= review.dueAfterLessonOrder;
}

export function exactLessonSetReadiness(
  database: EduTrackDatabase,
  enrolment: Enrolment,
  curriculumVersion: CurriculumVersion,
): LessonSetReadiness {
  const expectedTemplateIds = curriculumVersion.lessonTemplateIds;
  const expectedIds = new Set(expectedTemplateIds);
  const templates = new Map(database.lessonTemplates
    .filter((template) => template.curriculumVersionId === curriculumVersion.id)
    .map((template) => [template.id, template] as const));
  const lessons = database.lessonSessions
    .filter((lesson) => lesson.enrolmentId === enrolment.id && lesson.studentId === enrolment.studentId)
    .sort((left, right) => left.lessonOrder - right.lessonOrder);
  const lessonTemplateIds = new Set(lessons.map((lesson) => lesson.lessonTemplateId));
  const structurallyValid = expectedIds.size === expectedTemplateIds.length
    && lessons.length <= expectedTemplateIds.length
    && lessonTemplateIds.size === lessons.length
    && lessons.every((lesson) => {
      const template = templates.get(lesson.lessonTemplateId);
      return template !== undefined
        && expectedIds.has(lesson.lessonTemplateId)
        && template.curriculumVersionId === enrolment.curriculumVersionId
        && template.order === lesson.lessonOrder;
    });
  const valid = structurallyValid
    && expectedTemplateIds.length > 0
    && lessons.length === expectedTemplateIds.length
    && expectedTemplateIds.every((templateId) => {
      const template = templates.get(templateId);
      const lesson = lessons.find((candidate) => candidate.lessonTemplateId === templateId);
      return template !== undefined
        && lesson !== undefined
        && expectedIds.has(lesson.lessonTemplateId)
        && template.curriculumVersionId === enrolment.curriculumVersionId
        && template.order === lesson.lessonOrder;
    });
  return {
    valid,
    structurallyValid,
    lessons,
    expectedTotal: expectedTemplateIds.length,
    completed: lessons.filter((lesson) => lesson.status === "completed").length,
  };
}
