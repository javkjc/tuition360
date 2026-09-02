import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

const domainRecordTable = (name: string) => sqliteTable(name, {
  id: text("id").primaryKey(),
  schoolId: text("school_id"),
  studentId: text("student_id"),
  guardianId: text("guardian_id"),
  enrolmentId: text("enrolment_id"),
  definitionId: text("definition_id"),
  curriculumVersionId: text("curriculum_version_id"),
  assessmentVersionId: text("assessment_version_id"),
  rubricVersionId: text("rubric_version_id"),
  lessonTemplateId: text("lesson_template_id"),
  sessionId: text("session_id"),
  reportVersionId: text("report_version_id"),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  teacherId: text("teacher_id"),
  status: text("status"),
  kind: text("kind"),
  versionNumber: integer("version_number"),
  tokenHash: text("token_hash"),
  expiresAt: text("expires_at"),
  payload: text("payload").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const tuition360Schools = domainRecordTable("tuition360_schools");
export const tuition360StaffUsers = domainRecordTable("tuition360_staff_users");
export const tuition360Students = domainRecordTable("tuition360_students");
export const tuition360Guardians = domainRecordTable("tuition360_guardians");
export const tuition360AssessmentDefinitions = domainRecordTable("tuition360_assessment_definitions");
export const tuition360AssessmentVersions = domainRecordTable("tuition360_assessment_versions");
export const tuition360RubricDefinitions = domainRecordTable("tuition360_rubric_definitions");
export const tuition360RubricVersions = domainRecordTable("tuition360_rubric_versions");
export const tuition360CurriculumDefinitions = domainRecordTable("tuition360_curriculum_definitions");
export const tuition360CurriculumVersions = domainRecordTable("tuition360_curriculum_versions");
export const tuition360LessonTemplates = domainRecordTable("tuition360_lesson_templates");
export const tuition360Enrolments = domainRecordTable("tuition360_enrolments");
export const tuition360LessonSessions = domainRecordTable("tuition360_lesson_sessions");
export const tuition360AssessmentSessions = domainRecordTable("tuition360_assessment_sessions");
export const tuition360Reviews = domainRecordTable("tuition360_reviews");
export const tuition360ReportVersions = domainRecordTable("tuition360_report_versions");
export const tuition360ParentReportAccess = domainRecordTable("tuition360_parent_report_access");
export const tuition360ParentDecisions = domainRecordTable("tuition360_parent_decisions");
export const tuition360ActivityRecords = domainRecordTable("tuition360_activity_records");

export const tuition360StudentGuardians = sqliteTable("tuition360_student_guardians", {
  studentId: text("student_id").notNull(),
  guardianId: text("guardian_id").notNull(),
  isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
});

export const tuition360ScreeningResults = sqliteTable("tuition360_screening_results", {
  id: text("id").primaryKey(),
  screeningSessionId: text("screening_session_id").notNull(),
  studentId: text("student_id").notNull(),
  criterionId: text("criterion_id").notNull(),
  label: text("label").notNull(),
  weight: real("weight").notNull(),
  score: real("score").notNull(),
  payload: text("payload").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const tuition360ResourceRevisions = sqliteTable("tuition360_resource_revisions", {
  resourceKey: text("resource_key").primaryKey(),
  revision: integer("revision").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const tuition360Snapshots = sqliteTable("tuition360_snapshots", {
  snapshotId: text("snapshot_id").primaryKey(),
  revision: integer("revision").notNull(),
  payload: text("payload").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});
