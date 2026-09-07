import type { Tuition360Resource } from "../app/data/api-contract";
import type { EduTrackDatabase } from "../app/data/storage";
import { lessonMutationValidationError, lessonSessionTransitionError } from "../app/lib/domain/lesson-validation";
import { takeHomeAssignmentTransitionError, takeHomeMutationValidationError } from "../app/lib/domain/take-home-validation";
import { computeOverallScore, isValidRubricThresholds, resolveTier } from "../app/lib/domain/scoring";

export class InvalidDomainTransitionError extends Error {
  readonly name = "InvalidDomainTransitionError";
  readonly reason: string;

  constructor(reason: string) {
    super("Invalid Tuition360 domain transition");
    this.reason = reason;
  }
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function existingById<T extends { readonly id: string }>(before: readonly T[], id: string): T | null {
  return before.find((item) => item.id === id) ?? null;
}

function assertUniqueIds(database: EduTrackDatabase): void {
  const collections = [
    database.schools, database.staffUsers, database.students, database.guardians,
    database.assessmentDefinitions, database.assessmentVersions, database.rubricDefinitions,
    database.rubricVersions, database.curriculumDefinitions, database.curriculumVersions,
    database.lessonTemplates, database.enrolments, database.lessonSessions, database.assessmentSessions,
    database.reviews, database.reportVersions, database.takeHomeAssignments,
  ];
  for (const collection of collections) {
    if (new Set(collection.map((item) => item.id)).size !== collection.length) {
      throw new InvalidDomainTransitionError("duplicate_entity_id");
    }
  }
}

function validateDefinitionContent(database: EduTrackDatabase): void {
  const assessmentDefinitions = new Set(database.assessmentDefinitions.map((item) => item.id));
  for (const version of database.assessmentVersions) {
    if (!assessmentDefinitions.has(version.definitionId) || !Number.isFinite(version.maxCriterionScore) || version.maxCriterionScore <= 0 || version.criteria.length === 0) {
      throw new InvalidDomainTransitionError("assessment_definition_invalid");
    }
    const criterionIds = new Set(version.criteria.map((criterion) => criterion.id));
    const weightTotal = version.criteria.reduce((total, criterion) => total + criterion.weight, 0);
    if (criterionIds.size !== version.criteria.length || version.criteria.some((criterion) => criterion.id.trim() === "" || criterion.label.trim() === "" || !Number.isFinite(criterion.weight) || criterion.weight <= 0) || !Number.isFinite(weightTotal) || Math.abs(weightTotal - 1) > 0.000001) {
      throw new InvalidDomainTransitionError("assessment_criteria_invalid");
    }
  }
  const rubricDefinitions = new Set(database.rubricDefinitions.map((item) => item.id));
  for (const version of database.rubricVersions) {
    if (!rubricDefinitions.has(version.definitionId) || !isValidRubricThresholds(version.thresholds)) {
      throw new InvalidDomainTransitionError("rubric_thresholds_invalid");
    }
  }
  const curriculumDefinitions = new Set(database.curriculumDefinitions.map((item) => item.id));
  for (const version of database.curriculumVersions) {
    if (!curriculumDefinitions.has(version.definitionId)
      || !Number.isInteger(version.versionNumber) || version.versionNumber < 1
      || !Number.isInteger(version.midReviewLessonNumber) || version.midReviewLessonNumber < 1
      || !Number.isInteger(version.expectedDurationWeeks) || version.expectedDurationWeeks < 1) {
      throw new InvalidDomainTransitionError("curriculum_version_invalid");
    }
  }
  const curriculumVersionIds = new Set(database.curriculumVersions.map((version) => version.id));
  const templatesByVersion = new Map<string, number[]>();
  for (const template of database.lessonTemplates) {
    if (!curriculumVersionIds.has(template.curriculumVersionId) || !Number.isInteger(template.order) || template.order < 1) {
      throw new InvalidDomainTransitionError("lesson_template_invalid");
    }
    const orders = templatesByVersion.get(template.curriculumVersionId) ?? [];
    orders.push(template.order);
    templatesByVersion.set(template.curriculumVersionId, orders);
  }
  for (const orders of templatesByVersion.values()) {
    if (new Set(orders).size !== orders.length) throw new InvalidDomainTransitionError("lesson_template_order_conflict");
  }
}

function validateLifecycleAndResults(database: EduTrackDatabase): void {
  const assessmentVersions = new Map(database.assessmentVersions.map((item) => [item.id, item]));
  const rubricVersions = new Map(database.rubricVersions.map((item) => [item.id, item]));
  const primaryCounts = new Map<string, number>();
  for (const link of database.studentGuardians) {
    if (link.isPrimary) primaryCounts.set(link.studentId, (primaryCounts.get(link.studentId) ?? 0) + 1);
  }
  if ([...primaryCounts.values()].some((count) => count > 1)) throw new InvalidDomainTransitionError("multiple_primary_guardians");
  for (const enrolment of database.enrolments) {
    if (!Number.isFinite(Date.parse(enrolment.createdAt)) || (enrolment.status === "completed" && !enrolment.completedAt)) {
      throw new InvalidDomainTransitionError("enrolment_final_state_invalid");
    }
  }
  for (const session of database.assessmentSessions) {
    const assessment = assessmentVersions.get(session.assessmentVersionId);
    const rubric = rubricVersions.get(session.rubricVersionId);
    if (!assessment || !rubric) throw new InvalidDomainTransitionError("assessment_version_missing");
    const criteria = new Map(assessment.criteria.map((criterion) => [criterion.id, criterion]));
    const resultIds = new Set<string>();
    for (const result of session.criterionResults) {
      const criterion = criteria.get(result.criterionId);
      if (!criterion || resultIds.has(result.criterionId) || !Number.isFinite(result.score) || result.score < 0 || result.score > assessment.maxCriterionScore || result.label !== criterion.label || result.weight !== criterion.weight) {
        throw new InvalidDomainTransitionError("screening_result_invalid");
      }
      resultIds.add(result.criterionId);
    }
    if (session.status !== "completed") {
      if (session.completedAt !== null || session.overallScore !== null || session.tierResult !== null) throw new InvalidDomainTransitionError("screening_draft_state_invalid");
      continue;
    }
    if (!session.completedAt || session.overallScore === null || session.tierResult === null || session.criterionResults.length !== assessment.criteria.length || !Number.isFinite(session.overallScore)) {
      throw new InvalidDomainTransitionError("screening_final_state_invalid");
    }
    const expectedScore = computeOverallScore(assessment, session.criterionResults);
    const expectedTier = resolveTier(session.overallScore, rubric);
    if (session.overallScore !== expectedScore || expectedTier !== session.tierResult || (session.kind === "screening" && !session.recommendationCurriculumVersionId)) {
      throw new InvalidDomainTransitionError("screening_score_state_invalid");
    }
  }
}

function canTransition(from: EduTrackDatabase["enrolments"][number]["status"], to: EduTrackDatabase["enrolments"][number]["status"]): boolean {
  if (from === "recommended") return to === "parent_accepted" || to === "cancelled";
  if (from === "parent_accepted") return to === "enrolled" || to === "in_progress" || to === "cancelled";
  if (from === "enrolled") return to === "in_progress" || to === "cancelled";
  if (from === "in_progress") return to === "completed" || to === "cancelled";
  return false;
}

function validateEnrolmentTransitions(before: EduTrackDatabase, after: EduTrackDatabase): void {
  for (const previous of before.enrolments) {
    const next = existingById(after.enrolments, previous.id);
    if (!next) throw new InvalidDomainTransitionError("enrolment_history_removed");
    if (previous.studentId !== next.studentId || previous.curriculumVersionId !== next.curriculumVersionId || previous.teacherId !== next.teacherId || previous.sourceScreeningId !== next.sourceScreeningId || previous.previousEnrolmentId !== next.previousEnrolmentId || previous.sourceReviewId !== next.sourceReviewId) {
      throw new InvalidDomainTransitionError("enrolment_identity_changed");
    }
    if (previous.status !== next.status && previous.status === "in_progress" && next.status === "completed") {
      throw new InvalidDomainTransitionError("enrolment_completion_requires_review");
    }
    if (previous.status !== next.status && !canTransition(previous.status, next.status)) {
      throw new InvalidDomainTransitionError("enrolment_transition_invalid");
    }
  }
}

function validateReferences(database: EduTrackDatabase, deferredCollections: ReadonlySet<string> = new Set()): void {
  assertUniqueIds(database);
  validateDefinitionContent(database);
  validateLifecycleAndResults(database);
  const studentIds = new Set(database.students.map((student) => student.id));
  const curriculumVersionIds = new Set(database.curriculumVersions.map((version) => version.id));
  const lessonTemplates = new Map(database.lessonTemplates.map((template) => [template.id, template]));
  const assessmentVersionIds = new Set(database.assessmentVersions.map((version) => version.id));
  const rubricVersionIds = new Set(database.rubricVersions.map((version) => version.id));
  const enrolments = new Map(database.enrolments.map((enrolment) => [enrolment.id, enrolment]));
  const assessmentSessions = new Map(database.assessmentSessions.map((session) => [session.id, session]));
  const curriculumVersions = new Map(database.curriculumVersions.map((version) => [version.id, version]));
  const reviews = new Map(database.reviews.map((review) => [review.id, review]));
  const reports = new Map(database.reportVersions.map((report) => [report.id, report]));
  const staffIds = new Set(database.staffUsers.map((staff) => staff.id));
  const lessonSessions = new Map(database.lessonSessions.map((lesson) => [lesson.id, lesson]));

  const guardianIds = new Set(database.guardians.map((guardian) => guardian.id));
  const guardianLinks = new Set<string>();
  for (const link of database.studentGuardians) {
    const key = `${link.studentId}:${link.guardianId}`;
    if (!studentIds.has(link.studentId) || !guardianIds.has(link.guardianId) || guardianLinks.has(key)) {
      throw new InvalidDomainTransitionError("student_guardian_reference");
    }
    guardianLinks.add(key);
  }
  for (const enrolment of database.enrolments) {
    if (!studentIds.has(enrolment.studentId) || !curriculumVersionIds.has(enrolment.curriculumVersionId)) {
      throw new InvalidDomainTransitionError("enrolment_reference");
    }
    if (enrolment.sourceScreeningId !== undefined && enrolment.sourceScreeningId !== null) {
      const source = assessmentSessions.get(enrolment.sourceScreeningId);
      if (!source || source.kind !== "screening" || source.studentId !== enrolment.studentId || source.status !== "completed" || source.recommendationCurriculumVersionId !== enrolment.curriculumVersionId) {
        throw new InvalidDomainTransitionError("enrolment_screening_reference");
      }
    }
    const hasPrevious = enrolment.previousEnrolmentId !== undefined && enrolment.previousEnrolmentId !== null;
    const hasSourceReview = enrolment.sourceReviewId !== undefined && enrolment.sourceReviewId !== null;
    if (hasPrevious !== hasSourceReview) throw new InvalidDomainTransitionError("next_enrolment_provenance_shape");
    if (hasPrevious && hasSourceReview) {
      const previous = enrolments.get(enrolment.previousEnrolmentId as string);
      const review = reviews.get(enrolment.sourceReviewId as string);
      if (!previous || previous.id === enrolment.id || previous.studentId !== enrolment.studentId || previous.status !== "completed" || previous.completedAt === null) {
        throw new InvalidDomainTransitionError("next_enrolment_previous_reference");
      }
      if ((!review || !review.reportVersionId || !reports.has(review.reportVersionId)) && (deferredCollections.has("reviews") || deferredCollections.has("reportVersions"))) continue;
      const sourceReport = review?.reportVersionId ? reports.get(review.reportVersionId) : undefined;
      if (!review || review.id !== enrolment.sourceReviewId || review.enrolmentId !== previous.id || review.studentId !== enrolment.studentId || review.curriculumVersionId !== previous.curriculumVersionId || review.kind !== "final_review" || review.status !== "completed" || !sourceReport || sourceReport.type !== "curriculum_completion" || sourceReport.status !== "current" || sourceReport.reviewId !== review.id || sourceReport.sessionId !== review.sessionId || sourceReport.studentId !== previous.studentId || sourceReport.enrolmentId !== previous.id || sourceReport.curriculumVersionId !== previous.curriculumVersionId) {
        throw new InvalidDomainTransitionError("next_enrolment_review_reference");
      }
    }
  }
  const previousEnrolmentIds = database.enrolments.flatMap((enrolment) => enrolment.previousEnrolmentId ? [enrolment.previousEnrolmentId] : []);
  const sourceReviewIds = database.enrolments.flatMap((enrolment) => enrolment.sourceReviewId ? [enrolment.sourceReviewId] : []);
  if (new Set(previousEnrolmentIds).size !== previousEnrolmentIds.length || new Set(sourceReviewIds).size !== sourceReviewIds.length) {
    throw new InvalidDomainTransitionError("duplicate_next_enrolment_source");
  }
  for (const lesson of database.lessonSessions) {
    const enrolment = enrolments.get(lesson.enrolmentId);
    const template = lessonTemplates.get(lesson.lessonTemplateId);
    if (!enrolment || enrolment.studentId !== lesson.studentId || !template
      || template.curriculumVersionId !== enrolment.curriculumVersionId
      || template.order !== lesson.lessonOrder) {
      throw new InvalidDomainTransitionError("lesson_reference");
    }
    const payloadError = lessonMutationValidationError({
      activitiesConducted: lesson.activitiesConducted,
      teacherObservations: lesson.teacherObservations,
      resultSummary: lesson.resultSummary,
    });
    if (payloadError) throw new InvalidDomainTransitionError("lesson_payload_invalid");
    if (lesson.status === "completed" && lesson.conductedAt === null) throw new InvalidDomainTransitionError("lesson_final_state_invalid");
    if (lesson.status !== "completed" && lesson.conductedAt !== null) throw new InvalidDomainTransitionError("lesson_open_state_invalid");
  }
  for (const assignment of database.takeHomeAssignments) {
    const enrolment = enrolments.get(assignment.enrolmentId);
    const lesson = lessonSessions.get(assignment.lessonSessionId);
    if (!studentIds.has(assignment.studentId)
      || !enrolment
      || enrolment.studentId !== assignment.studentId
      || !lesson
      || lesson.studentId !== assignment.studentId
      || lesson.enrolmentId !== assignment.enrolmentId
      || !staffIds.has(assignment.assignedByStaffId)) {
      throw new InvalidDomainTransitionError("take_home_reference");
    }
    const payloadError = takeHomeMutationValidationError({
      title: assignment.title,
      instructions: assignment.instructions,
      summary: assignment.summary,
      attachmentRef: assignment.attachmentRef,
    });
    if (payloadError) throw new InvalidDomainTransitionError("take_home_payload_invalid");
    if (!Number.isInteger(assignment.revision)
      || assignment.revision < 1
      || assignment.status === "assigned" && assignment.completedAt !== null
      || assignment.status === "completed" && (assignment.completedAt === null || !Number.isFinite(Date.parse(assignment.completedAt)))) {
      throw new InvalidDomainTransitionError("take_home_state_invalid");
    }
  }
  if (new Set(database.takeHomeAssignments.map((assignment) => assignment.lessonSessionId)).size !== database.takeHomeAssignments.length) {
    throw new InvalidDomainTransitionError("duplicate_take_home_lesson");
  }
  for (const session of database.assessmentSessions) {
    if (!studentIds.has(session.studentId) || !assessmentVersionIds.has(session.assessmentVersionId) || !rubricVersionIds.has(session.rubricVersionId)) {
      throw new InvalidDomainTransitionError("assessment_reference");
    }
    if (session.recommendationCurriculumVersionId !== undefined && session.recommendationCurriculumVersionId !== null && !curriculumVersionIds.has(session.recommendationCurriculumVersionId)) {
      throw new InvalidDomainTransitionError("assessment_recommendation_reference");
    }
    if (session.enrolmentId !== null && enrolments.get(session.enrolmentId)?.studentId !== session.studentId) {
      throw new InvalidDomainTransitionError("assessment_student_scope");
    }
  }
  for (const review of database.reviews) {
    const recommendation: unknown = review.recommendation;
    if (recommendation !== undefined && recommendation !== null && typeof recommendation !== "string") {
      throw new InvalidDomainTransitionError("review_recommendation_invalid");
    }
    const enrolment = enrolments.get(review.enrolmentId);
    if (enrolment?.studentId !== review.studentId) {
      throw new InvalidDomainTransitionError("review_student_scope");
    }
    if (review.curriculumVersionId !== undefined && review.curriculumVersionId !== enrolment?.curriculumVersionId) throw new InvalidDomainTransitionError("review_curriculum_scope");
    if (review.reviewerId !== undefined && !staffIds.has(review.reviewerId)) throw new InvalidDomainTransitionError("review_reviewer_reference");
    if (review.sessionId !== null) {
      const session = assessmentSessions.get(review.sessionId);
      if (!session || session.studentId !== review.studentId || session.enrolmentId !== review.enrolmentId || session.kind !== review.kind) throw new InvalidDomainTransitionError("review_session_scope");
    }
    if (review.reportVersionId !== undefined && review.reportVersionId !== null) {
      const report = reports.get(review.reportVersionId);
      if (!report && deferredCollections.has("reportVersions")) continue;
      if (!report || report.reviewId !== review.id || report.studentId !== review.studentId || report.enrolmentId !== review.enrolmentId) throw new InvalidDomainTransitionError("review_report_scope");
    }
  }
  const finalReviewEnrolments = new Set<string>();
  for (const review of database.reviews.filter((item) => item.kind === "final_review")) {
    if (finalReviewEnrolments.has(review.enrolmentId)) throw new InvalidDomainTransitionError("duplicate_final_review");
    finalReviewEnrolments.add(review.enrolmentId);
  }
  for (const report of database.reportVersions) {
    if (!studentIds.has(report.studentId)) throw new InvalidDomainTransitionError("report_student_reference");
    if (report.enrolmentId !== null && enrolments.get(report.enrolmentId)?.studentId !== report.studentId) {
      throw new InvalidDomainTransitionError("report_enrolment_scope");
    }
    if (report.curriculumVersionId !== undefined && report.enrolmentId !== null && report.curriculumVersionId !== enrolments.get(report.enrolmentId)?.curriculumVersionId) throw new InvalidDomainTransitionError("report_curriculum_scope");
    if (report.reviewId !== undefined && report.reviewId !== null) {
      const review = database.reviews.find((item) => item.id === report.reviewId);
      if (!review && deferredCollections.has("reviews")) continue;
      if (!review || review.studentId !== report.studentId || review.enrolmentId !== report.enrolmentId || review.curriculumVersionId !== report.curriculumVersionId) throw new InvalidDomainTransitionError("report_review_scope");
      if (report.type === "curriculum_completion" && (review.kind !== "final_review" || review.status !== "completed" || review.sessionId !== report.sessionId)) {
        throw new InvalidDomainTransitionError("curriculum_completion_review_scope");
      }
    } else if (report.type === "curriculum_completion") {
      throw new InvalidDomainTransitionError("curriculum_completion_review_missing");
    }
    if (report.recommendationCurriculumVersionId !== undefined && report.recommendationCurriculumVersionId !== null) {
      const recommendation = curriculumVersions.get(report.recommendationCurriculumVersionId);
      if (!recommendation || (report.recommendationCurriculumDefinitionId !== null && recommendation.definitionId !== report.recommendationCurriculumDefinitionId)) {
        throw new InvalidDomainTransitionError("report_recommendation_reference");
      }
    }
  }
  for (const share of database.reportShares) {
    const report = reports.get(share.reportVersionId);
    const guardian = database.guardians.find((item) => item.id === share.guardianId);
    const linked = database.studentGuardians.some((link) => link.studentId === report?.studentId && link.guardianId === share.guardianId);
    if (!report || !guardian || !linked) throw new InvalidDomainTransitionError("report_share_scope");
  }
  for (const decision of database.parentDecisions) {
    const report = reports.get(decision.reportVersionId);
    const guardian = database.guardians.find((item) => item.id === decision.guardianId);
    const linked = database.studentGuardians.some((link) => link.studentId === decision.studentId && link.guardianId === decision.guardianId);
    if (!report || report.studentId !== decision.studentId || !guardian || !linked) {
      throw new InvalidDomainTransitionError("parent_decision_scope");
    }
  }
}

function validateImmutableCollections(before: EduTrackDatabase, after: EduTrackDatabase): void {
  // Curriculum versions and their lesson templates are immutable once published or
  // archived — same as every other versioned content type here — but a *draft* version
  // is deliberately fully mutable (add/edit/reorder/remove lesson templates, tune its
  // review points), and may be discarded entirely, right up until the moment it
  // publishes. Identity fields (definitionId, versionNumber) never change while drafting.
  for (const version of before.curriculumVersions) {
    const next = existingById(after.curriculumVersions, version.id);
    if (version.status !== "draft") {
      if (!next || !sameJson(version, next)) throw new InvalidDomainTransitionError("curriculum_version_immutable");
      continue;
    }
    if (!next) continue; // draft discarded outright
    if (version.definitionId !== next.definitionId || version.versionNumber !== next.versionNumber) {
      throw new InvalidDomainTransitionError("curriculum_version_immutable");
    }
  }
  for (const version of before.rubricVersions) {
    const next = existingById(after.rubricVersions, version.id);
    if (!next || !sameJson(version, next)) throw new InvalidDomainTransitionError("rubric_version_immutable");
  }
  for (const version of before.assessmentVersions) {
    const next = existingById(after.assessmentVersions, version.id);
    if (!next || !sameJson(version, next)) throw new InvalidDomainTransitionError("assessment_version_immutable");
  }
  const curriculumVersionStatusBefore = new Map(before.curriculumVersions.map((version) => [version.id, version.status]));
  const draftTemplateIdsBefore = new Set(
    before.lessonTemplates
      .filter((template) => curriculumVersionStatusBefore.get(template.curriculumVersionId) === "draft")
      .map((template) => template.id),
  );
  for (const template of before.lessonTemplates) {
    const next = existingById(after.lessonTemplates, template.id);
    if (!draftTemplateIdsBefore.has(template.id)) {
      if (!next || !sameJson(template, next)) throw new InvalidDomainTransitionError("lesson_template_immutable");
      continue;
    }
    // Draft-owned template: may be edited or removed outright, but never reassigned to a
    // different curriculum version (that would be smuggling content across a version
    // boundary rather than editing the draft it was created under).
    if (next && next.curriculumVersionId !== template.curriculumVersionId) throw new InvalidDomainTransitionError("lesson_template_immutable");
  }
  for (const template of after.lessonTemplates) {
    if (existingById(before.lessonTemplates, template.id)) continue; // handled above
    const versionExistedBefore = curriculumVersionStatusBefore.has(template.curriculumVersionId);
    if (!versionExistedBefore) continue; // the whole curriculum version is new in this same
    // write too (bulk/seed loading an already-published curriculum atomically) — that's not
    // "adding a lesson to an existing published version", which is what this guards against.
    if (curriculumVersionStatusBefore.get(template.curriculumVersionId) !== "draft") {
      throw new InvalidDomainTransitionError("lesson_template_immutable");
    }
  }
  for (const lesson of before.lessonSessions) {
    const next = existingById(after.lessonSessions, lesson.id);
    if (!next) throw new InvalidDomainTransitionError("lesson_history_removed");
    if (lessonSessionTransitionError(lesson, next)) throw new InvalidDomainTransitionError("lesson_transition_invalid");
  }
  for (const assignment of before.takeHomeAssignments) {
    const next = existingById(after.takeHomeAssignments, assignment.id);
    if (!next) throw new InvalidDomainTransitionError("take_home_history_removed");
    if (takeHomeAssignmentTransitionError(assignment, next)) throw new InvalidDomainTransitionError("take_home_transition_invalid");
  }
  for (const session of before.assessmentSessions) {
    const next = existingById(after.assessmentSessions, session.id);
    if (!next) throw new InvalidDomainTransitionError("assessment_history_removed");
    if (session.status === "completed" && !sameJson(session, next)) {
      throw new InvalidDomainTransitionError("assessment_history_changed");
    }
    if (session.studentId !== next.studentId || session.kind !== next.kind || session.assessmentVersionId !== next.assessmentVersionId || session.rubricVersionId !== next.rubricVersionId || session.enrolmentId !== next.enrolmentId) {
      throw new InvalidDomainTransitionError("assessment_source_changed");
    }
  }
  for (const review of before.reviews) {
    const next = existingById(after.reviews, review.id);
    if (!next) throw new InvalidDomainTransitionError("review_history_removed");
    if (review.studentId !== next.studentId || review.enrolmentId !== next.enrolmentId || review.kind !== next.kind || review.curriculumVersionId !== next.curriculumVersionId) throw new InvalidDomainTransitionError("review_identity_changed");
    if (review.status !== "completed" && next.status === "completed") throw new InvalidDomainTransitionError("review_completion_requires_command");
    if (review.status === "completed" && !sameJson(review, next)) throw new InvalidDomainTransitionError("review_final_state_invalid");
  }
  for (const report of before.reportVersions) {
    const next = existingById(after.reportVersions, report.id);
    if (!next) throw new InvalidDomainTransitionError("report_history_removed");
    const previousRecord = Object.fromEntries(Object.entries(report).filter(([key]) => key !== "status"));
    const nextRecord = Object.fromEntries(Object.entries(next).filter(([key]) => key !== "status"));
    if (!sameJson(previousRecord, nextRecord)) throw new InvalidDomainTransitionError("report_snapshot_changed");
  }
  for (const activity of before.activityRecords) {
    const next = existingById(after.activityRecords, activity.id);
    if (!next || !sameJson(activity, next)) throw new InvalidDomainTransitionError("activity_history_changed");
  }
}

export function validateResourceTransition(
  before: EduTrackDatabase,
  after: EduTrackDatabase,
  resource: Tuition360Resource,
  deferredCollections: ReadonlySet<string> = new Set(),
): void {
  validateReferences(after, deferredCollections);
  if (resource !== "dashboard") {
    validateImmutableCollections(before, after);
    validateEnrolmentTransitions(before, after);
  }
}
