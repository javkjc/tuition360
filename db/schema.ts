import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const domainColumns = () => ({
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

export const tuition360Schools = sqliteTable("tuition360_schools", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
});
export const tuition360StaffUsers = sqliteTable("tuition360_staff_users", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  schoolId: text("school_id").notNull(),
  status: text("status").notNull(),
}, (table) => ({
  schoolForeignKey: foreignKey({ columns: [table.schoolId], foreignColumns: [tuition360Schools.id] }),
  statusCheck: check("tuition360_staff_users_status_check", sql`${table.status} IN ('active', 'invited')`),
}));
export const tuition360StaffIdentities = sqliteTable("tuition360_staff_identities", {
  identityUserId: text("identity_user_id").primaryKey().notNull(),
  staffId: text("staff_id").notNull(),
  linkedAt: text("linked_at").notNull(),
}, (table) => ({
  staffForeignKey: foreignKey({ columns: [table.staffId], foreignColumns: [tuition360StaffUsers.id] }),
  staffUnique: uniqueIndex("tuition360_staff_identities_staff_uq").on(table.staffId),
}));
export const tuition360Students = sqliteTable("tuition360_students", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  schoolId: text("school_id").notNull(),
  teacherId: text("teacher_id").notNull(),
  status: text("status").notNull(),
}, (table) => ({
  schoolIndex: index("tuition360_students_school_idx").on(table.schoolId),
  schoolForeignKey: foreignKey({ columns: [table.schoolId], foreignColumns: [tuition360Schools.id] }),
  teacherForeignKey: foreignKey({ columns: [table.teacherId], foreignColumns: [tuition360StaffUsers.id] }),
  statusCheck: check("tuition360_students_status_check", sql`${table.status} IN ('active', 'awaiting_action', 'completed')`),
}));
export const tuition360Guardians = sqliteTable("tuition360_guardians", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id"),
  status: text("status").notNull(),
}, (table) => ({
  studentIndex: index("tuition360_guardians_student_idx").on(table.studentId),
  legacyStudentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  statusCheck: check("tuition360_guardians_status_check", sql`${table.status} IN ('active', 'pending_verification', 'revoked')`),
}));
export const tuition360AssessmentDefinitions = sqliteTable("tuition360_assessment_definitions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  schoolId: text("school_id").notNull(),
}, (table) => ({
  schoolForeignKey: foreignKey({ columns: [table.schoolId], foreignColumns: [tuition360Schools.id] }),
}));
export const tuition360AssessmentVersions = sqliteTable("tuition360_assessment_versions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  definitionId: text("definition_id").notNull(),
  status: text("status").notNull(),
  versionNumber: integer("version_number").notNull(),
}, (table) => ({
  definitionForeignKey: foreignKey({ columns: [table.definitionId], foreignColumns: [tuition360AssessmentDefinitions.id] }),
  versionUnique: uniqueIndex("tuition360_assessment_versions_definition_version_uq").on(table.definitionId, table.versionNumber),
  statusCheck: check("tuition360_assessment_versions_status_check", sql`${table.status} IN ('draft', 'published', 'archived')`),
  versionCheck: check("tuition360_assessment_versions_number_check", sql`${table.versionNumber} >= 1`),
}));
export const tuition360RubricDefinitions = sqliteTable("tuition360_rubric_definitions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  schoolId: text("school_id").notNull(),
}, (table) => ({
  schoolForeignKey: foreignKey({ columns: [table.schoolId], foreignColumns: [tuition360Schools.id] }),
}));
export const tuition360RubricVersions = sqliteTable("tuition360_rubric_versions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  definitionId: text("definition_id").notNull(),
  status: text("status").notNull(),
  versionNumber: integer("version_number").notNull(),
}, (table) => ({
  definitionForeignKey: foreignKey({ columns: [table.definitionId], foreignColumns: [tuition360RubricDefinitions.id] }),
  versionUnique: uniqueIndex("tuition360_rubric_versions_definition_version_uq").on(table.definitionId, table.versionNumber),
  statusCheck: check("tuition360_rubric_versions_status_check", sql`${table.status} IN ('draft', 'published', 'archived')`),
  versionCheck: check("tuition360_rubric_versions_number_check", sql`${table.versionNumber} >= 1`),
}));
export const tuition360CurriculumDefinitions = sqliteTable("tuition360_curriculum_definitions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  schoolId: text("school_id").notNull(),
}, (table) => ({
  schoolForeignKey: foreignKey({ columns: [table.schoolId], foreignColumns: [tuition360Schools.id] }),
}));
export const tuition360CurriculumVersions = sqliteTable("tuition360_curriculum_versions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  definitionId: text("definition_id").notNull(),
  status: text("status").notNull(),
  versionNumber: integer("version_number").notNull(),
}, (table) => ({
  definitionForeignKey: foreignKey({ columns: [table.definitionId], foreignColumns: [tuition360CurriculumDefinitions.id] }),
  versionUnique: uniqueIndex("tuition360_curriculum_versions_definition_version_uq").on(table.definitionId, table.versionNumber),
  statusCheck: check("tuition360_curriculum_versions_status_check", sql`${table.status} IN ('draft', 'published', 'archived')`),
  versionCheck: check("tuition360_curriculum_versions_number_check", sql`${table.versionNumber} >= 1`),
}));
export const tuition360LessonTemplates = sqliteTable("tuition360_lesson_templates", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  curriculumVersionId: text("curriculum_version_id").notNull(),
}, (table) => ({
  curriculumVersionForeignKey: foreignKey({ columns: [table.curriculumVersionId], foreignColumns: [tuition360CurriculumVersions.id] }),
}));
export const tuition360AssessmentSessions = sqliteTable("tuition360_assessment_sessions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id").notNull(),
  assessmentVersionId: text("assessment_version_id").notNull(),
  rubricVersionId: text("rubric_version_id").notNull(),
  teacherId: text("teacher_id").notNull(),
  status: text("status").notNull(),
  kind: text("kind").notNull(),
  recommendationCurriculumVersionId: text("recommendation_curriculum_version_id"),
}, (table) => ({
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  assessmentForeignKey: foreignKey({ columns: [table.assessmentVersionId], foreignColumns: [tuition360AssessmentVersions.id] }),
  rubricForeignKey: foreignKey({ columns: [table.rubricVersionId], foreignColumns: [tuition360RubricVersions.id] }),
  teacherForeignKey: foreignKey({ columns: [table.teacherId], foreignColumns: [tuition360StaffUsers.id] }),
  recommendationForeignKey: foreignKey({ columns: [table.recommendationCurriculumVersionId], foreignColumns: [tuition360CurriculumVersions.id] }),
  identityUnique: uniqueIndex("tuition360_assessment_sessions_id_student_uq").on(table.id, table.studentId),
  statusCheck: check("tuition360_assessment_sessions_status_check", sql`${table.status} IN ('draft', 'completed')`),
  kindCheck: check("tuition360_assessment_sessions_kind_check", sql`${table.kind} IN ('screening', 'mid_review', 'final_review')`),
}));
export const tuition360Enrolments = sqliteTable("tuition360_enrolments", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id").notNull(),
  curriculumVersionId: text("curriculum_version_id").notNull(),
  teacherId: text("teacher_id").notNull(),
  status: text("status").notNull(),
  sourceScreeningId: text("source_screening_id"),
  previousEnrolmentId: text("previous_enrolment_id"),
  sourceReviewId: text("source_review_id"),
  // E1 (flexible enrolment relationships, next-version-local/provisional —
  // migrations/0016_e1_relationship_metadata.sql; see
  // docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §9/§23). Additive
  // only, added via ALTER TABLE, not a table rebuild. As with
  // nextCurriculumProvenanceCheck above, the pairing/self-reference/
  // cross-student invariants here are documented via `check()` but actually
  // enforced by the migration's triggers (SQLite ALTER TABLE ADD COLUMN
  // cannot add a CHECK referencing other columns).
  relationshipType: text("relationship_type").notNull().default("independent"),
  predecessorEnrolmentId: text("predecessor_enrolment_id"),
  deliveryStartedAt: text("delivery_started_at"),
}, (table) => ({
  sourceScreeningUnique: uniqueIndex("tuition360_enrolments_source_screening_uq").on(table.sourceScreeningId).where(sql`${table.sourceScreeningId} IS NOT NULL`),
  previousEnrolmentUnique: uniqueIndex("tuition360_enrolments_previous_enrolment_uq").on(table.previousEnrolmentId).where(sql`${table.previousEnrolmentId} IS NOT NULL`),
  sourceReviewUnique: uniqueIndex("tuition360_enrolments_source_review_uq").on(table.sourceReviewId).where(sql`${table.sourceReviewId} IS NOT NULL`),
  predecessorEnrolmentUnique: uniqueIndex("tuition360_enrolments_predecessor_enrolment_uq").on(table.predecessorEnrolmentId).where(sql`${table.predecessorEnrolmentId} IS NOT NULL`),
  identityUnique: uniqueIndex("tuition360_enrolments_id_student_uq").on(table.id, table.studentId),
  studentIndex: index("tuition360_enrolments_student_idx").on(table.studentId),
  curriculumVersionIndex: index("tuition360_enrolments_curriculum_version_idx").on(table.curriculumVersionId),
  sourceScreeningIndex: index("tuition360_enrolments_source_screening_idx").on(table.sourceScreeningId),
  previousEnrolmentIndex: index("tuition360_enrolments_previous_enrolment_idx").on(table.previousEnrolmentId),
  sourceReviewIndex: index("tuition360_enrolments_source_review_idx").on(table.sourceReviewId),
  predecessorEnrolmentIndex: index("tuition360_enrolments_predecessor_enrolment_idx").on(table.predecessorEnrolmentId),
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  curriculumVersionForeignKey: foreignKey({ columns: [table.curriculumVersionId], foreignColumns: [tuition360CurriculumVersions.id] }),
  teacherForeignKey: foreignKey({ columns: [table.teacherId], foreignColumns: [tuition360StaffUsers.id] }),
  sourceScreeningForeignKey: foreignKey(() => ({ columns: [table.sourceScreeningId, table.studentId], foreignColumns: [tuition360AssessmentSessions.id, tuition360AssessmentSessions.studentId] })),
  // No Drizzle self-referential foreignKey() here (unlike sourceScreeningForeignKey
  // above, which targets a different, already-defined table): a closure
  // referencing tuition360Enrolments from inside its own sqliteTable(...)
  // initializer makes TypeScript infer this table's type as `any` (circular
  // initializer inference), which npx tsc --noEmit rejects. The identical
  // cross-student/self-reference guarantee is enforced for real by this
  // migration's tuition360_e1_relationship_insert_guard trigger instead —
  // see migrations/0016_e1_relationship_metadata.sql.
  statusCheck: check("tuition360_enrolments_status_check", sql`${table.status} IN ('recommended', 'parent_accepted', 'enrolled', 'in_progress', 'completed', 'cancelled')`),
  nextCurriculumProvenanceCheck: check("tuition360_enrolments_next_provenance_check", sql`(${table.previousEnrolmentId} IS NULL AND ${table.sourceReviewId} IS NULL) OR (${table.previousEnrolmentId} IS NOT NULL AND ${table.sourceReviewId} IS NOT NULL)`),
  relationshipTypeCheck: check("tuition360_enrolments_relationship_type_check", sql`${table.relationshipType} IN ('independent', 'progression')`),
  relationshipPredecessorPairingCheck: check("tuition360_enrolments_relationship_predecessor_pairing_check", sql`(${table.relationshipType} = 'independent' AND ${table.predecessorEnrolmentId} IS NULL) OR (${table.relationshipType} = 'progression' AND ${table.predecessorEnrolmentId} IS NOT NULL)`),
}));
export const tuition360LessonSessions = sqliteTable("tuition360_lesson_sessions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id").notNull(),
  enrolmentId: text("enrolment_id").notNull(),
  lessonTemplateId: text("lesson_template_id").notNull(),
  status: text("status").notNull(),
}, (table) => ({
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  enrolmentIndex: index("tuition360_lesson_sessions_enrolment_idx").on(table.enrolmentId),
  studentIndex: index("tuition360_lesson_sessions_student_idx").on(table.studentId),
  enrolmentForeignKey: foreignKey({ columns: [table.enrolmentId], foreignColumns: [tuition360Enrolments.id] }),
  enrolmentStudentForeignKey: foreignKey(() => ({ columns: [table.enrolmentId, table.studentId], foreignColumns: [tuition360Enrolments.id, tuition360Enrolments.studentId] })),
  templateForeignKey: foreignKey({ columns: [table.lessonTemplateId], foreignColumns: [tuition360LessonTemplates.id] }),
  statusCheck: check("tuition360_lesson_sessions_status_check", sql`${table.status} IN ('upcoming', 'current', 'completed')`),
}));
export const tuition360TakeHomeNotes = sqliteTable("tuition360_take_home_notes", {
  id: text("id").primaryKey().notNull(),
  studentId: text("student_id").notNull(),
  enrolmentId: text("enrolment_id").notNull(),
  lessonSessionId: text("lesson_session_id").notNull(),
  authorStaffId: text("author_staff_id").notNull(),
  note: text("note").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  payload: text("payload").notNull(),
}, (table) => ({
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  enrolmentForeignKey: foreignKey(() => ({ columns: [table.enrolmentId, table.studentId], foreignColumns: [tuition360Enrolments.id, tuition360Enrolments.studentId] })),
  lessonForeignKey: foreignKey(() => ({ columns: [table.lessonSessionId, table.enrolmentId, table.studentId], foreignColumns: [tuition360LessonSessions.id, tuition360LessonSessions.enrolmentId, tuition360LessonSessions.studentId] })),
  authorForeignKey: foreignKey({ columns: [table.authorStaffId], foreignColumns: [tuition360StaffUsers.id] }),
  studentIndex: index("tuition360_take_home_notes_student_idx").on(table.studentId),
  enrolmentIndex: index("tuition360_take_home_notes_enrolment_idx").on(table.enrolmentId),
  lessonIndex: index("tuition360_take_home_notes_lesson_idx").on(table.lessonSessionId),
  noteLengthCheck: check("tuition360_take_home_notes_note_length_check", sql`length(${table.note}) > 0 AND length(${table.note}) <= 4000`),
}));
export const tuition360Reviews = sqliteTable("tuition360_reviews", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id").notNull(),
  enrolmentId: text("enrolment_id").notNull(),
  status: text("status").notNull(),
  kind: text("kind").notNull(),
  reviewerId: text("reviewer_id").notNull(),
  revision: integer("revision").notNull().default(1),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at"),
}, (table) => ({
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  enrolmentIndex: index("tuition360_reviews_enrolment_idx").on(table.enrolmentId),
  studentStatusIndex: index("tuition360_reviews_student_status_idx").on(table.studentId, table.status),
  enrolmentStatusIndex: index("tuition360_reviews_enrolment_status_idx").on(table.enrolmentId, table.status),
  reportIndex: index("tuition360_reviews_report_idx").on(table.reportVersionId),
  enrolmentForeignKey: foreignKey(() => ({ columns: [table.enrolmentId, table.studentId], foreignColumns: [tuition360Enrolments.id, tuition360Enrolments.studentId] })),
  reviewerForeignKey: foreignKey({ columns: [table.reviewerId], foreignColumns: [tuition360StaffUsers.id] }),
  finalEnrolmentUnique: uniqueIndex("tuition360_reviews_final_enrolment_uq").on(table.enrolmentId).where(sql`${table.kind} = 'final_review'`),
  statusCheck: check("tuition360_reviews_status_check", sql`${table.status} IN ('scheduled', 'due', 'in_progress', 'completed')`),
  kindCheck: check("tuition360_reviews_kind_check", sql`${table.kind} IN ('mid_review', 'final_review')`),
  revisionCheck: check("tuition360_reviews_revision_check", sql`${table.revision} >= 1`),
  completedStateCheck: check("tuition360_reviews_completed_state_check", sql`(${table.status} = 'completed' AND ${table.completedAt} IS NOT NULL) OR (${table.status} <> 'completed' AND ${table.completedAt} IS NULL)`),
}));
export const tuition360ReportVersions = sqliteTable("tuition360_report_versions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id").notNull(),
  enrolmentId: text("enrolment_id"),
  status: text("status").notNull(),
  recommendationCurriculumVersionId: text("recommendation_curriculum_version_id"),
  reviewId: text("review_id"),
}, (table) => ({
  studentIndex: index("tuition360_reports_student_idx").on(table.studentId),
  reviewIndex: index("tuition360_reports_review_idx").on(table.reviewId),
  recommendationIndex: index("tuition360_reports_recommendation_idx").on(table.recommendationCurriculumVersionId),
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  enrolmentForeignKey: foreignKey(() => ({ columns: [table.enrolmentId, table.studentId], foreignColumns: [tuition360Enrolments.id, tuition360Enrolments.studentId] })),
  recommendationForeignKey: foreignKey({ columns: [table.recommendationCurriculumVersionId], foreignColumns: [tuition360CurriculumVersions.id] }),
  reviewForeignKey: foreignKey({ columns: [table.reviewId], foreignColumns: [tuition360Reviews.id] }),
  identityUnique: uniqueIndex("tuition360_report_versions_id_student_uq").on(table.id, table.studentId),
  reviewVersionUnique: uniqueIndex("tuition360_reports_review_version_uq").on(table.reviewId, table.versionNumber).where(sql`${table.reviewId} IS NOT NULL`),
  reviewCurrentUnique: uniqueIndex("tuition360_reports_review_current_uq").on(table.reviewId).where(sql`${table.reviewId} IS NOT NULL AND ${table.status} = 'current'`),
  statusCheck: check("tuition360_report_versions_status_check", sql`${table.status} IN ('current', 'superseded')`),
}));
export const tuition360ParentReportAccess = sqliteTable("tuition360_parent_report_access", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id").notNull(),
  guardianId: text("guardian_id").notNull(),
  reportVersionId: text("report_version_id").notNull(),
  status: text("status").notNull(),
  // Overrides domainColumns()'s nullable default: every share created from
  // this migration onward carries a mandatory 30-day expiry (see 0012).
  expiresAt: text("expires_at").notNull(),
}, (table) => ({
  tokenIndex: index("tuition360_parent_report_access_token_idx").on(table.tokenHash),
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  guardianForeignKey: foreignKey({ columns: [table.guardianId], foreignColumns: [tuition360Guardians.id] }),
  reportForeignKey: foreignKey({ columns: [table.reportVersionId, table.studentId], foreignColumns: [tuition360ReportVersions.id, tuition360ReportVersions.studentId] }),
  guardianStudentForeignKey: foreignKey(() => ({ columns: [table.studentId, table.guardianId], foreignColumns: [tuition360StudentGuardians.studentId, tuition360StudentGuardians.guardianId] })),
  statusCheck: check("tuition360_parent_report_access_status_check", sql`${table.status} IN ('sent', 'viewed', 'expired', 'revoked')`),
}));
export const tuition360ParentDecisions = sqliteTable("tuition360_parent_decisions", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id").notNull(),
  guardianId: text("guardian_id").notNull(),
  reportVersionId: text("report_version_id").notNull(),
}, (table) => ({
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  guardianForeignKey: foreignKey({ columns: [table.guardianId], foreignColumns: [tuition360Guardians.id] }),
  reportForeignKey: foreignKey({ columns: [table.reportVersionId, table.studentId], foreignColumns: [tuition360ReportVersions.id, tuition360ReportVersions.studentId] }),
  guardianStudentForeignKey: foreignKey(() => ({ columns: [table.studentId, table.guardianId], foreignColumns: [tuition360StudentGuardians.studentId, tuition360StudentGuardians.guardianId] })),
  reportGuardianUnique: uniqueIndex("tuition360_parent_decisions_report_guardian_uq").on(table.reportVersionId, table.guardianId),
}));
export const tuition360ActivityRecords = sqliteTable("tuition360_activity_records", {
  id: text("id").primaryKey().notNull(),
  ...domainColumns(),
  studentId: text("student_id"),
}, (table) => ({
  entityIndex: index("tuition360_activity_records_entity_idx").on(table.entityId),
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
}));

export const tuition360StudentGuardians = sqliteTable("tuition360_student_guardians", {
  studentId: text("student_id").notNull(),
  guardianId: text("guardian_id").notNull(),
  isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
}, (table) => ({
  primaryKey: primaryKey({ columns: [table.studentId, table.guardianId] }),
  primaryGuardian: uniqueIndex("tuition360_student_guardians_primary_uq").on(table.studentId).where(sql`${table.isPrimary} = 1`),
  guardianIndex: index("tuition360_student_guardians_guardian_idx").on(table.guardianId),
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  guardianForeignKey: foreignKey({ columns: [table.guardianId], foreignColumns: [tuition360Guardians.id] }),
  primaryFlagCheck: check("tuition360_student_guardians_primary_flag_check", sql`${table.isPrimary} IN (0, 1)`),
}));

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
}, (table) => ({
  screeningCriterion: uniqueIndex("tuition360_screening_results_session_criterion_uq").on(table.screeningSessionId, table.criterionId),
  studentForeignKey: foreignKey({ columns: [table.studentId], foreignColumns: [tuition360Students.id] }),
  sessionStudentForeignKey: foreignKey({ columns: [table.screeningSessionId, table.studentId], foreignColumns: [tuition360AssessmentSessions.id, tuition360AssessmentSessions.studentId] }),
  scoreDomain: check("tuition360_screening_results_score_domain", sql`${table.score} >= 0 AND ${table.score} <= 100`),
  weightDomain: check("tuition360_screening_results_weight_domain", sql`${table.weight} > 0 AND ${table.weight} <= 1`),
}));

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
