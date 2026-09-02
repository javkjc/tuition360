import type { Tuition360Resource } from "../app/data/api-contract";
import type { EduTrackDatabase } from "../app/data/storage";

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

function validateReferences(database: EduTrackDatabase): void {
  const studentIds = new Set(database.students.map((student) => student.id));
  const curriculumVersionIds = new Set(database.curriculumVersions.map((version) => version.id));
  const templateIds = new Set(database.lessonTemplates.map((template) => template.id));
  const assessmentVersionIds = new Set(database.assessmentVersions.map((version) => version.id));
  const rubricVersionIds = new Set(database.rubricVersions.map((version) => version.id));
  const enrolments = new Map(database.enrolments.map((enrolment) => [enrolment.id, enrolment]));
  const assessmentSessions = new Map(database.assessmentSessions.map((session) => [session.id, session]));
  const curriculumVersions = new Map(database.curriculumVersions.map((version) => [version.id, version]));
  const reports = new Map(database.reportVersions.map((report) => [report.id, report]));

  const guardianIds = new Set(database.guardians.map((guardian) => guardian.id));
  const guardianLinks = new Set<string>();
  for (const guardian of database.guardians) {
    if (guardian.studentId !== undefined && !studentIds.has(guardian.studentId)) {
      throw new InvalidDomainTransitionError("guardian_student_reference");
    }
  }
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
      if (!source || source.kind !== "screening" || source.studentId !== enrolment.studentId || source.status !== "completed") {
        throw new InvalidDomainTransitionError("enrolment_screening_reference");
      }
    }
  }
  for (const lesson of database.lessonSessions) {
    const enrolment = enrolments.get(lesson.enrolmentId);
    if (!enrolment || enrolment.studentId !== lesson.studentId || !templateIds.has(lesson.lessonTemplateId)) {
      throw new InvalidDomainTransitionError("lesson_reference");
    }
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
    if (enrolments.get(review.enrolmentId)?.studentId !== review.studentId) {
      throw new InvalidDomainTransitionError("review_student_scope");
    }
  }
  for (const report of database.reportVersions) {
    if (!studentIds.has(report.studentId)) throw new InvalidDomainTransitionError("report_student_reference");
    if (report.enrolmentId !== null && enrolments.get(report.enrolmentId)?.studentId !== report.studentId) {
      throw new InvalidDomainTransitionError("report_enrolment_scope");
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
    const legacyLinked = guardian?.studentId === report?.studentId;
    if (!report || !guardian || (!linked && !legacyLinked)) throw new InvalidDomainTransitionError("report_share_scope");
  }
  for (const decision of database.parentDecisions) {
    const report = reports.get(decision.reportVersionId);
    const guardian = database.guardians.find((item) => item.id === decision.guardianId);
    const linked = database.studentGuardians.some((link) => link.studentId === decision.studentId && link.guardianId === decision.guardianId);
    const legacyLinked = guardian?.studentId === decision.studentId;
    if (!report || report.studentId !== decision.studentId || !guardian || (!linked && !legacyLinked)) {
      throw new InvalidDomainTransitionError("parent_decision_scope");
    }
  }
}

function validateImmutableCollections(before: EduTrackDatabase, after: EduTrackDatabase): void {
  for (const version of before.curriculumVersions) {
    const next = existingById(after.curriculumVersions, version.id);
    if (!next || !sameJson(version, next)) throw new InvalidDomainTransitionError("curriculum_version_immutable");
  }
  for (const version of before.rubricVersions) {
    const next = existingById(after.rubricVersions, version.id);
    if (!next || !sameJson(version, next)) throw new InvalidDomainTransitionError("rubric_version_immutable");
  }
  for (const version of before.assessmentVersions) {
    const next = existingById(after.assessmentVersions, version.id);
    if (!next || !sameJson(version, next)) throw new InvalidDomainTransitionError("assessment_version_immutable");
  }
  for (const lesson of before.lessonSessions) {
    const next = existingById(after.lessonSessions, lesson.id);
    if (!next) throw new InvalidDomainTransitionError("lesson_history_removed");
    if (lesson.studentId !== next.studentId || lesson.enrolmentId !== next.enrolmentId || lesson.lessonTemplateId !== next.lessonTemplateId || lesson.lessonOrder !== next.lessonOrder || !sameJson(lesson.plannedActivitiesSnapshot, next.plannedActivitiesSnapshot)) {
      throw new InvalidDomainTransitionError("lesson_history_changed");
    }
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
): void {
  validateReferences(after);
  if (resource !== "dashboard") validateImmutableCollections(before, after);
}
