import type {
  ActivityRecord,
  AssessmentDefinition,
  AssessmentSession,
  AssessmentVersion,
  CurriculumDefinition,
  CurriculumVersion,
  Enrolment,
  Guardian,
  LessonSession,
  LessonTemplate,
  ParentDecision,
  ReportShare,
  ReportVersion,
  ReportType,
  Review,
  RubricVersion,
  StaffUser,
  Student,
  StudentGuardian,
  TakeHomeAssignment,
} from "../lib/domain/types";
import type { EduTrackDatabase, StorageAdapter } from "./storage";

/**
 * Repository boundary: all data access goes through here.
 * Finders return null when a record does not exist — callers must handle
 * the null explicitly. Silent "fall back to another record" is forbidden.
 */
export interface Lookup<T> {
  record: T | null;
}

export class EduTrackRepository {
  private listeners = new Set<() => void>();
  private snapshotVersion = 0;

  constructor(private storage: StorageAdapter) {}

  // -- change notification -------------------------------------------------

  getSnapshot(): EduTrackDatabase {
    return this.storage.load();
  }

  /** Applies a transformation atomically and notifies subscribers. */
  mutate(transform: (database: EduTrackDatabase) => EduTrackDatabase): void | Promise<boolean> {
    const next = transform(this.storage.load());
    const saveResult = this.storage.save(next);
    if (saveResult instanceof Promise) {
      return saveResult.then((acknowledged) => {
        this.snapshotVersion += 1;
        this.listeners.forEach((listener) => listener());
        return acknowledged;
      });
    }
    this.snapshotVersion += 1;
    this.listeners.forEach((listener) => listener());
  }

  replaceSnapshot(database: EduTrackDatabase): void {
    this.storage.save(database);
    this.snapshotVersion += 1;
    this.listeners.forEach((listener) => listener());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getVersion(): number {
    return this.snapshotVersion;
  }

  // -- lookups (null when missing — never fall back to another record) ------

  studentById(id: string): Student | null {
    return this.getSnapshot().students.find((student) => student.id === id) ?? null;
  }

  guardianByStudent(studentId: string): Guardian | null {
    return this.guardiansForStudent(studentId).find((guardian) => guardian.id === this.primaryGuardianId(studentId)) ?? this.guardiansForStudent(studentId)[0] ?? null;
  }

  guardianById(id: string): Guardian | null {
    return this.getSnapshot().guardians.find((guardian) => guardian.id === id) ?? null;
  }

  guardiansForStudent(studentId: string): Guardian[] {
    const database = this.getSnapshot();
    const linkedIds = database.studentGuardians
      .filter((link) => link.studentId === studentId)
      .sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary))
      .map((link) => link.guardianId);
    return linkedIds.flatMap((id) => database.guardians.find((guardian) => guardian.id === id) ?? []);
  }

  studentGuardianLinksForStudent(studentId: string): StudentGuardian[] {
    return this.getSnapshot().studentGuardians.filter((link) => link.studentId === studentId);
  }

  private primaryGuardianId(studentId: string): string | null {
    return this.getSnapshot().studentGuardians.find((link) => link.studentId === studentId && link.isPrimary)?.guardianId ?? null;
  }

  staffById(id: string): StaffUser | null {
    return this.getSnapshot().staffUsers.find((staff) => staff.id === id) ?? null;
  }

  schoolById(id: string) {
    return this.getSnapshot().schools.find((school) => school.id === id) ?? null;
  }

  assessmentSessionById(id: string): AssessmentSession | null {
    return this.getSnapshot().assessmentSessions.find((session) => session.id === id) ?? null;
  }

  assessmentVersionById(id: string): AssessmentVersion | null {
    return this.getSnapshot().assessmentVersions.find((version) => version.id === id) ?? null;
  }

  assessmentDefinitionById(id: string): AssessmentDefinition | null {
    return this.getSnapshot().assessmentDefinitions.find((definition) => definition.id === id) ?? null;
  }

  rubricVersionById(id: string): RubricVersion | null {
    return this.getSnapshot().rubricVersions.find((version) => version.id === id) ?? null;
  }

  curriculumDefinitionById(id: string): CurriculumDefinition | null {
    return this.getSnapshot().curriculumDefinitions.find((definition) => definition.id === id) ?? null;
  }

  curriculumVersionById(id: string): CurriculumVersion | null {
    return this.getSnapshot().curriculumVersions.find((version) => version.id === id) ?? null;
  }

  enrolmentById(id: string): Enrolment | null {
    return this.getSnapshot().enrolments.find((enrolment) => enrolment.id === id) ?? null;
  }

  lessonSessionById(id: string): LessonSession | null {
    return this.getSnapshot().lessonSessions.find((session) => session.id === id) ?? null;
  }

  takeHomeAssignmentById(id: string): TakeHomeAssignment | null {
    return this.getSnapshot().takeHomeAssignments.find((assignment) => assignment.id === id) ?? null;
  }

  reviewById(id: string): Review | null {
    return this.getSnapshot().reviews.find((review) => review.id === id) ?? null;
  }

  reportVersionById(id: string): ReportVersion | null {
    return this.getSnapshot().reportVersions.find((report) => report.id === id) ?? null;
  }

  reportShareByToken(token: string): ReportShare | null {
    return this.getSnapshot().reportShares.find((share) => share.token === token) ?? null;
  }

  // -- collections ----------------------------------------------------------

  students(): Student[] {
    return this.getSnapshot().students;
  }

  guardians(): Guardian[] {
    return this.getSnapshot().guardians;
  }

  staff(): StaffUser[] {
    return this.getSnapshot().staffUsers;
  }

  enrolmentsForStudent(studentId: string): Enrolment[] {
    return this.getSnapshot().enrolments.filter((enrolment) => enrolment.studentId === studentId);
  }

  lessonSessionsForEnrolment(enrolmentId: string): LessonSession[] {
    return this.getSnapshot()
      .lessonSessions.filter((session) => session.enrolmentId === enrolmentId)
      .sort((a, b) => a.lessonOrder - b.lessonOrder);
  }

  takeHomeAssignmentsForStudent(studentId: string): TakeHomeAssignment[] {
    return this.getSnapshot().takeHomeAssignments.filter((assignment) => assignment.studentId === studentId);
  }

  takeHomeAssignmentsForEnrolment(enrolmentId: string): TakeHomeAssignment[] {
    return this.getSnapshot().takeHomeAssignments.filter((assignment) => assignment.enrolmentId === enrolmentId);
  }

  takeHomeAssignmentForLessonSession(lessonSessionId: string): TakeHomeAssignment | null {
    return this.getSnapshot().takeHomeAssignments.find((assignment) => assignment.lessonSessionId === lessonSessionId) ?? null;
  }

  assessmentSessionsForStudent(studentId: string): AssessmentSession[] {
    return this.getSnapshot().assessmentSessions.filter(
      (session) => session.studentId === studentId && session.status === "completed",
    );
  }

  completedScreeningForStudent(studentId: string): AssessmentSession | null {
    return (
      this.getSnapshot()
        .assessmentSessions.find(
          (session) =>
            session.studentId === studentId &&
            session.kind === "screening" &&
            session.status === "completed",
        ) ?? null
    );
  }

  reviewsForStudent(studentId: string): Review[] {
    return this.getSnapshot().reviews.filter((review) => review.studentId === studentId);
  }

  reviewsForEnrolment(enrolmentId: string): Review[] {
    return this.getSnapshot().reviews.filter((review) => review.enrolmentId === enrolmentId);
  }

  reportVersionsForStudent(studentId: string): ReportVersion[] {
    return this.getSnapshot().reportVersions.filter((report) => report.studentId === studentId);
  }

  latestReportVersion(studentId: string, type: ReportType): ReportVersion | null {
    const versions = this.getSnapshot()
      .reportVersions.filter(
        (report) => report.studentId === studentId && report.type === type,
      )
      .sort((a, b) => b.versionNumber - a.versionNumber);
    return versions[0] ?? null;
  }

  currentReportVersions(): ReportVersion[] {
    return this.getSnapshot().reportVersions.filter((report) => report.status === "current");
  }

  parentDecisionsForReport(reportVersionId: string): ParentDecision[] {
    return this.getSnapshot().parentDecisions.filter(
      (decision) => decision.reportVersionId === reportVersionId,
    );
  }

  activitiesForStudent(studentId: string, limit?: number): ActivityRecord[] {
    const records = this.getSnapshot()
      .activityRecords.filter((record) => record.studentId === studentId)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    return limit ? records.slice(0, limit) : records;
  }

  recentActivities(limit: number): ActivityRecord[] {
    return [...this.getSnapshot().activityRecords]
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .slice(0, limit);
  }

  lessonTemplatesByIds(ids: string[]): LessonTemplate[] {
    return ids
      .map((id) => this.getSnapshot().lessonTemplates.find((template) => template.id === id))
      .filter((template): template is LessonTemplate => template !== null);
  }

  lessonTemplateByOrder(curriculumVersionId: string, order: number): LessonTemplate | null {
    return (
      this.getSnapshot().lessonTemplates.find(
        (template) => template.curriculumVersionId === curriculumVersionId && template.order === order,
      ) ?? null
    );
  }

  curriculumDefinitions(): CurriculumDefinition[] {
    return this.getSnapshot().curriculumDefinitions;
  }
}
