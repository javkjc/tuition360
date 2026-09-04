import type { Enrolment, LessonSession, LessonTemplate, TakeHomeAssignment } from "./types";

export const TAKE_HOME_MUTATION_LIMITS = {
  maxTitleLength: 160,
  maxInstructionLength: 6000,
  maxSummaryLength: 1200,
  maxAttachmentRefLength: 240,
} as const;

export type TakeHomeMutationPayload = Readonly<{
  readonly title: string | null;
  readonly instructions: string;
  readonly summary: string | null;
  readonly attachmentRef: string | null;
}>;

export function takeHomeSourceReferenceError(
  enrolment: Enrolment | null,
  lesson: LessonSession | null,
  template: LessonTemplate | null,
): string | null {
  if (!enrolment || !lesson || !template
    || lesson.enrolmentId !== enrolment.id
    || lesson.studentId !== enrolment.studentId
    || template.curriculumVersionId !== enrolment.curriculumVersionId
    || template.order !== lesson.lessonOrder) {
    return "Take-home source lesson is not attached to the enrolment curriculum";
  }
  if (lesson.status === "upcoming") return "Take-home work can only be assigned for a delivered lesson";
  return null;
}

export function takeHomeMutationValidationError(input: TakeHomeMutationPayload): string | null {
  if (input.title !== null && input.title.length > TAKE_HOME_MUTATION_LIMITS.maxTitleLength) {
    return `Take-home title must be ${TAKE_HOME_MUTATION_LIMITS.maxTitleLength} characters or fewer`;
  }
  if (input.instructions.length === 0) return "Take-home instructions are required";
  if (input.instructions.length > TAKE_HOME_MUTATION_LIMITS.maxInstructionLength) {
    return `Take-home instructions must be ${TAKE_HOME_MUTATION_LIMITS.maxInstructionLength} characters or fewer`;
  }
  if (input.summary !== null && input.summary.length > TAKE_HOME_MUTATION_LIMITS.maxSummaryLength) {
    return `Take-home summary must be ${TAKE_HOME_MUTATION_LIMITS.maxSummaryLength} characters or fewer`;
  }
  if (input.attachmentRef !== null && input.attachmentRef.length > TAKE_HOME_MUTATION_LIMITS.maxAttachmentRefLength) {
    return `Take-home attachment reference must be ${TAKE_HOME_MUTATION_LIMITS.maxAttachmentRefLength} characters or fewer`;
  }
  if (input.attachmentRef !== null) return "Take-home attachments are not supported yet";
  return null;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function takeHomeAssignmentTransitionError(previous: TakeHomeAssignment | null, next: TakeHomeAssignment): string | null {
  const payloadError = takeHomeMutationValidationError({
    title: next.title,
    instructions: next.instructions,
    summary: next.summary,
    attachmentRef: next.attachmentRef,
  });
  if (payloadError) return payloadError;
  if (!Number.isInteger(next.revision) || next.revision < 1) return "Take-home revision is invalid";
  if (next.status === "assigned" && next.completedAt !== null) return "Assigned take-home work cannot have a completion timestamp";
  if (next.status === "completed" && (next.completedAt === null || !Number.isFinite(Date.parse(next.completedAt)))) {
    return "Completed take-home work requires a valid completion timestamp";
  }
  if (!previous) return next.status === "assigned" && next.revision === 1 ? null : "New take-home work must start assigned at revision 1";
  if (previous.id !== next.id
    || previous.studentId !== next.studentId
    || previous.enrolmentId !== next.enrolmentId
    || previous.lessonSessionId !== next.lessonSessionId
    || previous.assignedByStaffId !== next.assignedByStaffId
    || previous.assignedAt !== next.assignedAt
    || previous.createdAt !== next.createdAt) {
    return "Take-home identity is immutable";
  }
  if (previous.status === "completed" && !sameJson(previous, next)) return "Completed take-home work is immutable";
  if (sameJson(previous, next)) return null;
  if (previous.status === "assigned" && next.status !== "assigned" && next.status !== "completed") return "Take-home status transition is invalid";
  if (next.revision !== previous.revision + 1) return "Take-home revision must increase by one";
  if (previous.status === "completed" && next.status !== "completed") return "Completed take-home work cannot reopen";
  if (next.status === "assigned" && next.completedAt !== null) return "Assigned take-home work cannot have a completion timestamp";
  return null;
}
