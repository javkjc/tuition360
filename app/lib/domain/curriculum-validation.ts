import type { Enrolment, LessonTemplate } from "./types";

export const CURRICULUM_DEFINITION_LIMITS = {
  maxNameLength: 160,
  maxCodeLength: 24,
  maxDescriptionLength: 4000,
} as const;

export type CurriculumDefinitionMutationPayload = Readonly<{
  readonly name: string;
  readonly code: string;
  readonly description: string;
}>;

export function curriculumDefinitionValidationError(input: CurriculumDefinitionMutationPayload): string | null {
  if (input.name.trim().length === 0) return "Curriculum name is required";
  if (input.name.length > CURRICULUM_DEFINITION_LIMITS.maxNameLength) {
    return `Curriculum name must be ${CURRICULUM_DEFINITION_LIMITS.maxNameLength} characters or fewer`;
  }
  if (input.code.trim().length === 0) return "Curriculum code is required";
  if (input.code.length > CURRICULUM_DEFINITION_LIMITS.maxCodeLength) {
    return `Curriculum code must be ${CURRICULUM_DEFINITION_LIMITS.maxCodeLength} characters or fewer`;
  }
  if (input.description.length > CURRICULUM_DEFINITION_LIMITS.maxDescriptionLength) {
    return `Curriculum description must be ${CURRICULUM_DEFINITION_LIMITS.maxDescriptionLength} characters or fewer`;
  }
  return null;
}

export const CURRICULUM_VERSION_LIMITS = {
  maxFinalReviewRequirementsLength: 4000,
  maxExpectedDurationWeeks: 260, // 5 years — a generous, arbitrary ceiling against fat-finger input
} as const;

export type CurriculumVersionMutationPayload = Readonly<{
  readonly midReviewLessonNumber: number;
  readonly expectedDurationWeeks: number;
  readonly finalReviewRequirements: string;
}>;

export function curriculumVersionValidationError(input: CurriculumVersionMutationPayload): string | null {
  if (!Number.isInteger(input.midReviewLessonNumber) || input.midReviewLessonNumber < 1) {
    return "Mid-review lesson number must be a whole number of at least 1";
  }
  if (!Number.isInteger(input.expectedDurationWeeks) || input.expectedDurationWeeks < 1) {
    return "Expected duration must be a whole number of at least 1 week";
  }
  if (input.expectedDurationWeeks > CURRICULUM_VERSION_LIMITS.maxExpectedDurationWeeks) {
    return `Expected duration must be ${CURRICULUM_VERSION_LIMITS.maxExpectedDurationWeeks} weeks or fewer`;
  }
  if (input.finalReviewRequirements.length > CURRICULUM_VERSION_LIMITS.maxFinalReviewRequirementsLength) {
    return `Final review requirements must be ${CURRICULUM_VERSION_LIMITS.maxFinalReviewRequirementsLength} characters or fewer`;
  }
  return null;
}

export const LESSON_TEMPLATE_LIMITS = {
  maxTitleLength: 160,
  maxOverviewLength: 4000,
  maxObjectives: 20,
  maxObjectiveLength: 240,
  maxPlannedActivities: 20,
  maxPlannedActivityLength: 240,
} as const;

export type LessonTemplateMutationPayload = Readonly<{
  readonly title: string;
  readonly overview: string;
  readonly objectives: readonly string[];
  readonly plannedActivities: readonly string[];
}>;

export function lessonTemplateMutationValidationError(input: LessonTemplateMutationPayload): string | null {
  if (input.title.trim().length === 0) return "Lesson title is required";
  if (input.title.length > LESSON_TEMPLATE_LIMITS.maxTitleLength) {
    return `Lesson title must be ${LESSON_TEMPLATE_LIMITS.maxTitleLength} characters or fewer`;
  }
  if (input.overview.length > LESSON_TEMPLATE_LIMITS.maxOverviewLength) {
    return `Lesson overview must be ${LESSON_TEMPLATE_LIMITS.maxOverviewLength} characters or fewer`;
  }
  if (input.objectives.length > LESSON_TEMPLATE_LIMITS.maxObjectives) {
    return `A lesson can have at most ${LESSON_TEMPLATE_LIMITS.maxObjectives} objectives`;
  }
  if (input.objectives.some((objective) => objective.length > LESSON_TEMPLATE_LIMITS.maxObjectiveLength)) {
    return `Each objective must be ${LESSON_TEMPLATE_LIMITS.maxObjectiveLength} characters or fewer`;
  }
  if (input.plannedActivities.length > LESSON_TEMPLATE_LIMITS.maxPlannedActivities) {
    return `A lesson can have at most ${LESSON_TEMPLATE_LIMITS.maxPlannedActivities} planned activities`;
  }
  if (input.plannedActivities.some((activity) => activity.length > LESSON_TEMPLATE_LIMITS.maxPlannedActivityLength)) {
    return `Each planned activity must be ${LESSON_TEMPLATE_LIMITS.maxPlannedActivityLength} characters or fewer`;
  }
  return null;
}

/**
 * What "actually deliverable" means for publish, per the product summary:
 *  - at least one lesson template
 *  - lesson templates form a contiguous 1..N sequence (no gaps/duplicates —
 *    reorder/add/remove are expected to already guarantee this; checked again
 *    here as the last gate before publish)
 *  - the mid-review point falls within [1, lastLessonNumber) — at least
 *    lesson 1 and strictly before the last lesson (a review "due after" the
 *    final lesson would be indistinguishable from the final review). A
 *    single-lesson curriculum has no room for a mid-review distinct from the
 *    final lesson, so mid-review is not required as part of readiness there.
 *  - final review requirements are recorded (non-empty) — there is no
 *    structured "final review requirement" concept yet, so this is the one
 *    thing that can be checked: that staff wrote something down
 * This list is a judgment call, not a specified business rule — see the
 * report for the explicit call-out.
 */
export function curriculumPublishReadinessErrors(
  version: CurriculumVersionMutationPayload,
  templates: readonly Pick<LessonTemplate, "order">[],
): readonly string[] {
  const errors: string[] = [];
  if (templates.length === 0) {
    errors.push("At least one lesson template is required before publishing");
  } else {
    const orders = [...templates.map((template) => template.order)].sort((left, right) => left - right);
    const contiguous = orders.every((order, index) => order === index + 1);
    if (!contiguous) errors.push("Lesson templates must form a contiguous sequence with no gaps or duplicate positions");
    const lastLessonNumber = templates.length;
    if (lastLessonNumber > 1 && (version.midReviewLessonNumber < 1 || version.midReviewLessonNumber >= lastLessonNumber)) {
      errors.push("The mid-review point must be at least lesson 1 and fall before the final lesson");
    }
  }
  if (version.finalReviewRequirements.trim().length === 0) {
    errors.push("Final review requirements must be recorded before publishing");
  }
  return errors;
}

/**
 * Enrolments still pinned to a curriculum version that are not in a terminal
 * state — the exact set that blocks archiving that version. Shared by the
 * domain guard in `EduTrackService.archiveCurriculumVersion` (which enforces
 * the block) and the client's diff-based sync layer (which, given only a
 * before/after snapshot with no side channel for caller intent, has to work
 * out on its own whether a locally-succeeded archive needed `force` in order
 * to replay that same flag against the real HTTP API) — one predicate, two
 * call sites that each need it for a different reason.
 */
export function activeEnrolmentsBlockingArchive(
  enrolments: readonly Pick<Enrolment, "curriculumVersionId" | "status">[],
  versionId: string,
): readonly Pick<Enrolment, "curriculumVersionId" | "status">[] {
  return enrolments.filter((item) => item.curriculumVersionId === versionId && item.status !== "completed" && item.status !== "cancelled");
}
