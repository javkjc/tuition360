PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tuition360_resource_revisions (
  resource_key TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tuition360_schools (
  id TEXT PRIMARY KEY NOT NULL,
  school_id TEXT,
  student_id TEXT,
  guardian_id TEXT,
  enrolment_id TEXT,
  definition_id TEXT,
  curriculum_version_id TEXT,
  assessment_version_id TEXT,
  rubric_version_id TEXT,
  lesson_template_id TEXT,
  session_id TEXT,
  report_version_id TEXT,
  entity_type TEXT,
  entity_id TEXT,
  teacher_id TEXT,
  status TEXT,
  kind TEXT,
  version_number INTEGER,
  token_hash TEXT,
  expires_at TEXT,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tuition360_staff_users AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_students AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_guardians AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_assessment_definitions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_assessment_versions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_rubric_definitions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_rubric_versions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_curriculum_definitions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_curriculum_versions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_lesson_templates AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_enrolments AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_lesson_sessions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_assessment_sessions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_reviews AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_report_versions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_parent_report_access AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_parent_decisions AS SELECT * FROM tuition360_schools WHERE 0;
CREATE TABLE IF NOT EXISTS tuition360_activity_records AS SELECT * FROM tuition360_schools WHERE 0;

CREATE TABLE IF NOT EXISTS tuition360_student_guardians (
  student_id TEXT NOT NULL,
  guardian_id TEXT NOT NULL,
  PRIMARY KEY (student_id, guardian_id),
  FOREIGN KEY (student_id) REFERENCES tuition360_students(id) ON DELETE CASCADE,
  FOREIGN KEY (guardian_id) REFERENCES tuition360_guardians(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tuition360_screening_results (
  id TEXT PRIMARY KEY NOT NULL,
  screening_session_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  criterion_id TEXT NOT NULL,
  label TEXT NOT NULL,
  weight REAL NOT NULL,
  score REAL NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (screening_session_id, criterion_id),
  FOREIGN KEY (screening_session_id) REFERENCES tuition360_assessment_sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES tuition360_students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS tuition360_students_school_idx
  ON tuition360_students(school_id);
CREATE INDEX IF NOT EXISTS tuition360_guardians_student_idx
  ON tuition360_guardians(student_id);
CREATE INDEX IF NOT EXISTS tuition360_enrolments_student_idx
  ON tuition360_enrolments(student_id);
CREATE INDEX IF NOT EXISTS tuition360_enrolments_curriculum_version_idx
  ON tuition360_enrolments(curriculum_version_id);
CREATE INDEX IF NOT EXISTS tuition360_assessment_sessions_student_idx
  ON tuition360_assessment_sessions(student_id);
CREATE INDEX IF NOT EXISTS tuition360_assessment_sessions_rubric_idx
  ON tuition360_assessment_sessions(rubric_version_id);
CREATE INDEX IF NOT EXISTS tuition360_lesson_sessions_enrolment_idx
  ON tuition360_lesson_sessions(enrolment_id);
CREATE INDEX IF NOT EXISTS tuition360_reports_student_idx
  ON tuition360_report_versions(student_id);
CREATE INDEX IF NOT EXISTS tuition360_parent_report_access_token_idx
  ON tuition360_parent_report_access(token_hash);
CREATE INDEX IF NOT EXISTS tuition360_activity_records_entity_idx
  ON tuition360_activity_records(entity_id);

CREATE UNIQUE INDEX IF NOT EXISTS tuition360_schools_id_idx ON tuition360_schools(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_staff_users_id_idx ON tuition360_staff_users(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_students_id_idx ON tuition360_students(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_guardians_id_idx ON tuition360_guardians(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_assessment_definitions_id_idx ON tuition360_assessment_definitions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_assessment_versions_id_idx ON tuition360_assessment_versions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_rubric_definitions_id_idx ON tuition360_rubric_definitions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_rubric_versions_id_idx ON tuition360_rubric_versions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_curriculum_definitions_id_idx ON tuition360_curriculum_definitions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_curriculum_versions_id_idx ON tuition360_curriculum_versions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_lesson_templates_id_idx ON tuition360_lesson_templates(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_enrolments_id_idx ON tuition360_enrolments(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_lesson_sessions_id_idx ON tuition360_lesson_sessions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_assessment_sessions_id_idx ON tuition360_assessment_sessions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_reviews_id_idx ON tuition360_reviews(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_report_versions_id_idx ON tuition360_report_versions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_parent_report_access_id_idx ON tuition360_parent_report_access(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_parent_decisions_id_idx ON tuition360_parent_decisions(id);
CREATE UNIQUE INDEX IF NOT EXISTS tuition360_activity_records_id_idx ON tuition360_activity_records(id);
