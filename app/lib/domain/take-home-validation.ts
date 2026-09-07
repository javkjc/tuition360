import type { Enrolment, LessonSession, LessonTemplate, TakeHomeNote } from "./types";

export const TAKE_HOME_NOTE_LIMITS = {
  maxNoteLength: 4000,
} as const;

export function takeHomeNoteSourceReferenceError(
  enrolment: Enrolment | null,
  lesson: LessonSession | null,
  template: LessonTemplate | null,
): string | null {
  if (!enrolment || !lesson || !template
    || lesson.enrolmentId !== enrolment.id
    || lesson.studentId !== enrolment.studentId
    || template.curriculumVersionId !== enrolment.curriculumVersionId
    || template.order !== lesson.lessonOrder) {
    return "Take-home note source lesson is not attached to the enrolment curriculum";
  }
  if (lesson.status === "upcoming") return "Take-home notes can only be added for a delivered lesson";
  return null;
}

export function takeHomeNoteValidationError(note: string): string | null {
  if (note.trim().length === 0) return "Take-home note text is required";
  if (note.length > TAKE_HOME_NOTE_LIMITS.maxNoteLength) {
    return `Take-home note must be ${TAKE_HOME_NOTE_LIMITS.maxNoteLength} characters or fewer`;
  }
  return null;
}

export function takeHomeNoteTransitionError(previous: TakeHomeNote | null, next: TakeHomeNote): string | null {
  const payloadError = takeHomeNoteValidationError(next.note);
  if (payloadError) return payloadError;
  if (!previous) return null;
  if (previous.id !== next.id
    || previous.studentId !== next.studentId
    || previous.enrolmentId !== next.enrolmentId
    || previous.lessonSessionId !== next.lessonSessionId
    || previous.authorStaffId !== next.authorStaffId
    || previous.createdAt !== next.createdAt) {
    return "Take-home note identity is immutable";
  }
  return null;
}
