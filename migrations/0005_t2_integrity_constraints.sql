PRAGMA foreign_keys = ON;
PRAGMA legacy_alter_table = ON;
PRAGMA defer_foreign_keys = ON;

INSERT INTO tuition360_schools (id, payload, updated_at)
SELECT NULL, '', ''
WHERE EXISTS (
  SELECT 1 FROM pragma_foreign_key_check
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_staff_users
    WHERE school_id IS NULL OR NOT EXISTS (SELECT 1 FROM tuition360_schools parent WHERE parent.id = tuition360_staff_users.school_id)
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_students
    WHERE school_id IS NULL OR teacher_id IS NULL
      OR NOT EXISTS (SELECT 1 FROM tuition360_schools parent WHERE parent.id = tuition360_students.school_id)
      OR NOT EXISTS (SELECT 1 FROM tuition360_staff_users teacher WHERE teacher.id = tuition360_students.teacher_id)
      OR status NOT IN ('active', 'awaiting_action', 'completed')
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_assessment_versions
    WHERE definition_id IS NULL OR version_number IS NULL OR version_number < 1
      OR status NOT IN ('draft', 'published', 'archived')
      OR NOT EXISTS (SELECT 1 FROM tuition360_assessment_definitions parent WHERE parent.id = tuition360_assessment_versions.definition_id)
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_rubric_versions
    WHERE definition_id IS NULL OR version_number IS NULL OR version_number < 1
      OR status NOT IN ('draft', 'published', 'archived')
      OR NOT EXISTS (SELECT 1 FROM tuition360_rubric_definitions parent WHERE parent.id = tuition360_rubric_versions.definition_id)
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_curriculum_versions
    WHERE definition_id IS NULL OR version_number IS NULL OR version_number < 1
      OR status NOT IN ('draft', 'published', 'archived')
      OR NOT EXISTS (SELECT 1 FROM tuition360_curriculum_definitions parent WHERE parent.id = tuition360_curriculum_versions.definition_id)
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_assessment_sessions
    WHERE student_id IS NULL OR assessment_version_id IS NULL OR rubric_version_id IS NULL
      OR teacher_id IS NULL OR status NOT IN ('draft', 'completed')
      OR kind NOT IN ('screening', 'mid_review', 'final_review')
      OR NOT EXISTS (SELECT 1 FROM tuition360_students student WHERE student.id = tuition360_assessment_sessions.student_id)
      OR NOT EXISTS (SELECT 1 FROM tuition360_assessment_versions assessment WHERE assessment.id = tuition360_assessment_sessions.assessment_version_id)
      OR NOT EXISTS (SELECT 1 FROM tuition360_rubric_versions rubric WHERE rubric.id = tuition360_assessment_sessions.rubric_version_id)
      OR NOT EXISTS (SELECT 1 FROM tuition360_staff_users teacher WHERE teacher.id = tuition360_assessment_sessions.teacher_id)
      OR (recommendation_curriculum_version_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM tuition360_curriculum_versions version WHERE version.id = tuition360_assessment_sessions.recommendation_curriculum_version_id
      ))
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_enrolments
    WHERE student_id IS NULL OR curriculum_version_id IS NULL OR teacher_id IS NULL
      OR status NOT IN ('recommended', 'parent_accepted', 'enrolled', 'in_progress', 'completed', 'cancelled')
      OR NOT EXISTS (SELECT 1 FROM tuition360_students student WHERE student.id = tuition360_enrolments.student_id)
      OR NOT EXISTS (SELECT 1 FROM tuition360_curriculum_versions version WHERE version.id = tuition360_enrolments.curriculum_version_id)
      OR (source_screening_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM tuition360_assessment_sessions session
        WHERE session.id = tuition360_enrolments.source_screening_id
          AND session.student_id = tuition360_enrolments.student_id
          AND session.kind = 'screening'
          AND session.status = 'completed'
          AND session.recommendation_curriculum_version_id = tuition360_enrolments.curriculum_version_id
      ))
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_assessment_sessions
    WHERE enrolment_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM tuition360_enrolments enrolment
      WHERE enrolment.id = tuition360_assessment_sessions.enrolment_id
        AND enrolment.student_id = tuition360_assessment_sessions.student_id
    )
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_report_versions
    WHERE student_id IS NULL OR status NOT IN ('current', 'superseded')
      OR NOT EXISTS (SELECT 1 FROM tuition360_students student WHERE student.id = tuition360_report_versions.student_id)
      OR (enrolment_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM tuition360_enrolments enrolment
        WHERE enrolment.id = tuition360_report_versions.enrolment_id
          AND enrolment.student_id = tuition360_report_versions.student_id
      ))
      OR (recommendation_curriculum_version_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM tuition360_curriculum_versions version WHERE version.id = tuition360_report_versions.recommendation_curriculum_version_id
      ))
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_parent_report_access
    WHERE student_id IS NULL OR guardian_id IS NULL OR report_version_id IS NULL
      OR status NOT IN ('sent', 'viewed', 'expired', 'revoked')
      OR NOT EXISTS (SELECT 1 FROM tuition360_students student WHERE student.id = tuition360_parent_report_access.student_id)
      OR NOT EXISTS (SELECT 1 FROM tuition360_guardians guardian WHERE guardian.id = tuition360_parent_report_access.guardian_id)
      OR NOT EXISTS (
        SELECT 1 FROM tuition360_report_versions report
        WHERE report.id = tuition360_parent_report_access.report_version_id
          AND report.student_id = tuition360_parent_report_access.student_id
      )
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_parent_decisions
    WHERE student_id IS NULL OR guardian_id IS NULL OR report_version_id IS NULL
      OR NOT EXISTS (SELECT 1 FROM tuition360_students student WHERE student.id = tuition360_parent_decisions.student_id)
      OR NOT EXISTS (SELECT 1 FROM tuition360_guardians guardian WHERE guardian.id = tuition360_parent_decisions.guardian_id)
      OR NOT EXISTS (
        SELECT 1 FROM tuition360_report_versions report
        WHERE report.id = tuition360_parent_decisions.report_version_id
          AND report.student_id = tuition360_parent_decisions.student_id
      )
      OR NOT EXISTS (
        SELECT 1 FROM tuition360_student_guardians link
        WHERE link.student_id = tuition360_parent_decisions.student_id
          AND link.guardian_id = tuition360_parent_decisions.guardian_id
      )
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_parent_report_access
    WHERE NOT EXISTS (
      SELECT 1 FROM tuition360_student_guardians link
      WHERE link.student_id = tuition360_parent_report_access.student_id
        AND link.guardian_id = tuition360_parent_report_access.guardian_id
    )
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_guardians guardian
    WHERE guardian.student_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM tuition360_students student WHERE student.id = guardian.student_id)
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_student_guardians link
    WHERE link.student_id IS NULL OR link.guardian_id IS NULL
      OR NOT EXISTS (SELECT 1 FROM tuition360_students student WHERE student.id = link.student_id)
      OR NOT EXISTS (SELECT 1 FROM tuition360_guardians guardian WHERE guardian.id = link.guardian_id)
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_screening_results result
    WHERE result.screening_session_id IS NULL OR result.student_id IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM tuition360_assessment_sessions session
        WHERE session.id = result.screening_session_id AND session.student_id = result.student_id
      )
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_assessment_versions
    GROUP BY definition_id, version_number HAVING COUNT(*) > 1
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_rubric_versions
    GROUP BY definition_id, version_number HAVING COUNT(*) > 1
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_curriculum_versions
    GROUP BY definition_id, version_number HAVING COUNT(*) > 1
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_enrolments
    WHERE source_screening_id IS NOT NULL
    GROUP BY source_screening_id HAVING COUNT(*) > 1
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_student_guardians
    WHERE is_primary = 1
    GROUP BY student_id HAVING COUNT(*) > 1
  )
  OR EXISTS (
  SELECT 1 FROM tuition360_parent_decisions
    GROUP BY report_version_id, guardian_id HAVING COUNT(*) > 1
);

INSERT OR IGNORE INTO tuition360_student_guardians (student_id, guardian_id, is_primary, created_at)
SELECT student_id, id, 0, updated_at
FROM tuition360_guardians
WHERE student_id IS NOT NULL;

UPDATE tuition360_guardians
SET student_id = NULL,
    payload = json_remove(payload, '$.studentId')
WHERE student_id IS NOT NULL;

ALTER TABLE tuition360_schools RENAME TO tuition360_schools_legacy;
ALTER TABLE tuition360_staff_users RENAME TO tuition360_staff_users_legacy;
ALTER TABLE tuition360_students RENAME TO tuition360_students_legacy;
ALTER TABLE tuition360_guardians RENAME TO tuition360_guardians_legacy;
ALTER TABLE tuition360_assessment_definitions RENAME TO tuition360_assessment_definitions_legacy;
ALTER TABLE tuition360_assessment_versions RENAME TO tuition360_assessment_versions_legacy;
ALTER TABLE tuition360_rubric_definitions RENAME TO tuition360_rubric_definitions_legacy;
ALTER TABLE tuition360_rubric_versions RENAME TO tuition360_rubric_versions_legacy;
ALTER TABLE tuition360_curriculum_definitions RENAME TO tuition360_curriculum_definitions_legacy;
ALTER TABLE tuition360_curriculum_versions RENAME TO tuition360_curriculum_versions_legacy;
ALTER TABLE tuition360_enrolments RENAME TO tuition360_enrolments_legacy;
ALTER TABLE tuition360_assessment_sessions RENAME TO tuition360_assessment_sessions_legacy;
ALTER TABLE tuition360_report_versions RENAME TO tuition360_report_versions_legacy;
ALTER TABLE tuition360_parent_report_access RENAME TO tuition360_parent_report_access_legacy;
ALTER TABLE tuition360_parent_decisions RENAME TO tuition360_parent_decisions_legacy;
ALTER TABLE tuition360_student_guardians RENAME TO tuition360_student_guardians_legacy;
ALTER TABLE tuition360_screening_results RENAME TO tuition360_screening_results_legacy;
ALTER TABLE tuition360_activity_records RENAME TO tuition360_activity_records_legacy;

CREATE TABLE tuition360_schools (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT, guardian_id TEXT,
  enrolment_id TEXT, definition_id TEXT, curriculum_version_id TEXT,
  assessment_version_id TEXT, rubric_version_id TEXT, lesson_template_id TEXT,
  session_id TEXT, report_version_id TEXT, entity_type TEXT, entity_id TEXT,
  teacher_id TEXT, status TEXT, kind TEXT, version_number INTEGER,
  token_hash TEXT, expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE tuition360_staff_users (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT NOT NULL REFERENCES tuition360_schools(id),
  student_id TEXT, guardian_id TEXT, enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT, status TEXT NOT NULL CHECK(status IN ('active','invited')),
  kind TEXT, version_number INTEGER, token_hash TEXT, expires_at TEXT,
  payload TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE tuition360_students (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT NOT NULL REFERENCES tuition360_schools(id),
  student_id TEXT, guardian_id TEXT, enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT NOT NULL REFERENCES tuition360_staff_users(id),
  status TEXT NOT NULL CHECK(status IN ('active','awaiting_action','completed')),
  kind TEXT, version_number INTEGER, token_hash TEXT, expires_at TEXT,
  payload TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE tuition360_guardians (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT REFERENCES tuition360_students(id),
  guardian_id TEXT, enrolment_id TEXT, definition_id TEXT, curriculum_version_id TEXT,
  assessment_version_id TEXT, rubric_version_id TEXT, lesson_template_id TEXT,
  session_id TEXT, report_version_id TEXT, entity_type TEXT, entity_id TEXT, teacher_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('active','pending_verification','revoked')),
  kind TEXT, version_number INTEGER, token_hash TEXT, expires_at TEXT,
  payload TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE tuition360_student_guardians (
  student_id TEXT NOT NULL REFERENCES tuition360_students(id), guardian_id TEXT NOT NULL REFERENCES tuition360_guardians(id),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK(is_primary IN (0,1)), created_at TEXT NOT NULL,
  PRIMARY KEY(student_id, guardian_id)
);
CREATE TABLE tuition360_assessment_definitions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT NOT NULL REFERENCES tuition360_schools(id),
  student_id TEXT, guardian_id TEXT, enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT, status TEXT, kind TEXT, version_number INTEGER,
  token_hash TEXT, expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE tuition360_assessment_versions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT, guardian_id TEXT,
  enrolment_id TEXT, definition_id TEXT NOT NULL REFERENCES tuition360_assessment_definitions(id),
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT, status TEXT NOT NULL CHECK(status IN ('draft','published','archived')),
  kind TEXT, version_number INTEGER NOT NULL CHECK(version_number >= 1), token_hash TEXT,
  expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(definition_id, version_number)
);
CREATE TABLE tuition360_rubric_definitions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT NOT NULL REFERENCES tuition360_schools(id),
  student_id TEXT, guardian_id TEXT, enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT, status TEXT, kind TEXT, version_number INTEGER,
  token_hash TEXT, expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE tuition360_rubric_versions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT, guardian_id TEXT,
  enrolment_id TEXT, definition_id TEXT NOT NULL REFERENCES tuition360_rubric_definitions(id),
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT, status TEXT NOT NULL CHECK(status IN ('draft','published','archived')),
  kind TEXT, version_number INTEGER NOT NULL CHECK(version_number >= 1), token_hash TEXT,
  expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(definition_id, version_number)
);
CREATE TABLE tuition360_curriculum_definitions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT NOT NULL REFERENCES tuition360_schools(id),
  student_id TEXT, guardian_id TEXT, enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT, status TEXT, kind TEXT, version_number INTEGER,
  token_hash TEXT, expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE tuition360_curriculum_versions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT, guardian_id TEXT,
  enrolment_id TEXT, definition_id TEXT NOT NULL REFERENCES tuition360_curriculum_definitions(id),
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT, status TEXT NOT NULL CHECK(status IN ('draft','published','archived')),
  kind TEXT, version_number INTEGER NOT NULL CHECK(version_number >= 1), token_hash TEXT,
  expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(definition_id, version_number)
);
CREATE TABLE tuition360_assessment_sessions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT, enrolment_id TEXT, definition_id TEXT, curriculum_version_id TEXT,
  assessment_version_id TEXT NOT NULL REFERENCES tuition360_assessment_versions(id),
  rubric_version_id TEXT NOT NULL REFERENCES tuition360_rubric_versions(id), lesson_template_id TEXT,
  session_id TEXT, report_version_id TEXT, entity_type TEXT, entity_id TEXT,
  teacher_id TEXT NOT NULL REFERENCES tuition360_staff_users(id),
  status TEXT NOT NULL CHECK(status IN ('draft','completed')),
  kind TEXT NOT NULL CHECK(kind IN ('screening','mid_review','final_review')),
  version_number INTEGER, token_hash TEXT, expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  recommendation_curriculum_version_id TEXT REFERENCES tuition360_curriculum_versions(id),
  UNIQUE(id, student_id),
  FOREIGN KEY(enrolment_id, student_id) REFERENCES tuition360_enrolments(id, student_id)
);
CREATE TABLE tuition360_enrolments (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT, enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT NOT NULL REFERENCES tuition360_curriculum_versions(id),
  assessment_version_id TEXT, rubric_version_id TEXT, lesson_template_id TEXT, session_id TEXT,
  report_version_id TEXT, entity_type TEXT, entity_id TEXT,
  teacher_id TEXT NOT NULL REFERENCES tuition360_staff_users(id),
  status TEXT NOT NULL CHECK(status IN ('recommended','parent_accepted','enrolled','in_progress','completed','cancelled')),
  kind TEXT, version_number INTEGER, token_hash TEXT, expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  source_screening_id TEXT, FOREIGN KEY(source_screening_id, student_id)
    REFERENCES tuition360_assessment_sessions(id, student_id)
);
CREATE UNIQUE INDEX tuition360_enrolments_id_student_uq
  ON tuition360_enrolments(id, student_id);
CREATE TABLE tuition360_report_versions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT, enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT, lesson_template_id TEXT,
  session_id TEXT, report_version_id TEXT, entity_type TEXT, entity_id TEXT, teacher_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('current','superseded')), kind TEXT, version_number INTEGER,
  token_hash TEXT, expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  recommendation_curriculum_version_id TEXT REFERENCES tuition360_curriculum_versions(id),
  UNIQUE(id, student_id),
  FOREIGN KEY(enrolment_id, student_id) REFERENCES tuition360_enrolments(id, student_id)
);
CREATE TABLE tuition360_parent_report_access (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT NOT NULL REFERENCES tuition360_guardians(id), enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT, lesson_template_id TEXT,
  session_id TEXT, report_version_id TEXT NOT NULL, entity_type TEXT, entity_id TEXT, teacher_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('sent','viewed','expired','revoked')), kind TEXT, version_number INTEGER,
  token_hash TEXT, expires_at TEXT, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  FOREIGN KEY(report_version_id, student_id) REFERENCES tuition360_report_versions(id, student_id),
  FOREIGN KEY(student_id, guardian_id) REFERENCES tuition360_student_guardians(student_id, guardian_id)
);
CREATE TABLE tuition360_parent_decisions (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT NOT NULL REFERENCES tuition360_guardians(id), enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT, lesson_template_id TEXT,
  session_id TEXT, report_version_id TEXT NOT NULL, entity_type TEXT, entity_id TEXT, teacher_id TEXT,
  status TEXT, kind TEXT, version_number INTEGER, token_hash TEXT, expires_at TEXT,
  payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  FOREIGN KEY(report_version_id, student_id) REFERENCES tuition360_report_versions(id, student_id),
  FOREIGN KEY(student_id, guardian_id) REFERENCES tuition360_student_guardians(student_id, guardian_id)
);
CREATE TABLE tuition360_screening_results (
  id TEXT PRIMARY KEY NOT NULL, screening_session_id TEXT NOT NULL, student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  criterion_id TEXT NOT NULL, label TEXT NOT NULL, weight REAL NOT NULL CHECK(weight > 0 AND weight <= 1),
  score REAL NOT NULL CHECK(score >= 0 AND score <= 100), payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(screening_session_id, criterion_id),
  FOREIGN KEY(screening_session_id, student_id) REFERENCES tuition360_assessment_sessions(id, student_id)
);
CREATE TABLE tuition360_activity_records (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT REFERENCES tuition360_students(id), guardian_id TEXT,
  enrolment_id TEXT, definition_id TEXT, curriculum_version_id TEXT, assessment_version_id TEXT,
  rubric_version_id TEXT, lesson_template_id TEXT, session_id TEXT, report_version_id TEXT,
  entity_type TEXT, entity_id TEXT, teacher_id TEXT,
  status TEXT, kind TEXT, version_number INTEGER, token_hash TEXT, expires_at TEXT,
  payload TEXT NOT NULL, updated_at TEXT NOT NULL
);

INSERT INTO tuition360_schools SELECT * FROM tuition360_schools_legacy;
INSERT INTO tuition360_staff_users SELECT * FROM tuition360_staff_users_legacy;
INSERT INTO tuition360_students SELECT * FROM tuition360_students_legacy;
INSERT INTO tuition360_guardians SELECT * FROM tuition360_guardians_legacy;
INSERT INTO tuition360_student_guardians SELECT * FROM tuition360_student_guardians_legacy;
INSERT INTO tuition360_assessment_definitions SELECT * FROM tuition360_assessment_definitions_legacy;
INSERT INTO tuition360_assessment_versions SELECT * FROM tuition360_assessment_versions_legacy;
INSERT INTO tuition360_rubric_definitions SELECT * FROM tuition360_rubric_definitions_legacy;
INSERT INTO tuition360_rubric_versions SELECT * FROM tuition360_rubric_versions_legacy;
INSERT INTO tuition360_curriculum_definitions SELECT * FROM tuition360_curriculum_definitions_legacy;
INSERT INTO tuition360_curriculum_versions SELECT * FROM tuition360_curriculum_versions_legacy;
INSERT INTO tuition360_assessment_sessions SELECT * FROM tuition360_assessment_sessions_legacy;
INSERT INTO tuition360_enrolments SELECT * FROM tuition360_enrolments_legacy;
INSERT INTO tuition360_report_versions SELECT * FROM tuition360_report_versions_legacy;
INSERT INTO tuition360_parent_report_access SELECT * FROM tuition360_parent_report_access_legacy;
INSERT INTO tuition360_parent_decisions SELECT * FROM tuition360_parent_decisions_legacy;
INSERT INTO tuition360_screening_results SELECT * FROM tuition360_screening_results_legacy;
INSERT INTO tuition360_activity_records SELECT * FROM tuition360_activity_records_legacy;

INSERT INTO tuition360_schools (id, payload, updated_at)
SELECT NULL, '', ''
WHERE EXISTS (SELECT 1 FROM pragma_foreign_key_check);

DROP TABLE tuition360_activity_records_legacy;
DROP TABLE tuition360_screening_results_legacy;
DROP TABLE tuition360_student_guardians_legacy;
DROP TABLE tuition360_parent_decisions_legacy;
DROP TABLE tuition360_parent_report_access_legacy;
DROP TABLE tuition360_report_versions_legacy;
DROP TABLE tuition360_enrolments_legacy;
DROP TABLE tuition360_assessment_sessions_legacy;
DROP TABLE tuition360_curriculum_versions_legacy;
DROP TABLE tuition360_curriculum_definitions_legacy;
DROP TABLE tuition360_rubric_versions_legacy;
DROP TABLE tuition360_rubric_definitions_legacy;
DROP TABLE tuition360_assessment_versions_legacy;
DROP TABLE tuition360_assessment_definitions_legacy;
DROP TABLE tuition360_guardians_legacy;
DROP TABLE tuition360_students_legacy;
DROP TABLE tuition360_staff_users_legacy;
DROP TABLE tuition360_schools_legacy;

DROP INDEX IF EXISTS tuition360_schools_id_idx;
DROP INDEX IF EXISTS tuition360_staff_users_id_idx;
DROP INDEX IF EXISTS tuition360_students_id_idx;
DROP INDEX IF EXISTS tuition360_guardians_id_idx;
DROP INDEX IF EXISTS tuition360_assessment_definitions_id_idx;
DROP INDEX IF EXISTS tuition360_assessment_versions_id_idx;
DROP INDEX IF EXISTS tuition360_rubric_definitions_id_idx;
DROP INDEX IF EXISTS tuition360_rubric_versions_id_idx;
DROP INDEX IF EXISTS tuition360_curriculum_definitions_id_idx;
DROP INDEX IF EXISTS tuition360_curriculum_versions_id_idx;
DROP INDEX IF EXISTS tuition360_enrolments_id_idx;
DROP INDEX IF EXISTS tuition360_assessment_sessions_id_idx;
DROP INDEX IF EXISTS tuition360_report_versions_id_idx;
DROP INDEX IF EXISTS tuition360_parent_report_access_id_idx;
DROP INDEX IF EXISTS tuition360_parent_decisions_id_idx;
DROP INDEX IF EXISTS tuition360_activity_records_id_idx;
DROP INDEX IF EXISTS tuition360_students_school_idx;
DROP INDEX IF EXISTS tuition360_guardians_student_idx;
DROP INDEX IF EXISTS tuition360_enrolments_student_idx;
DROP INDEX IF EXISTS tuition360_enrolments_curriculum_version_idx;
DROP INDEX IF EXISTS tuition360_assessment_sessions_student_idx;
DROP INDEX IF EXISTS tuition360_assessment_sessions_rubric_idx;
DROP INDEX IF EXISTS tuition360_reports_student_idx;
DROP INDEX IF EXISTS tuition360_parent_report_access_token_idx;
DROP INDEX IF EXISTS tuition360_activity_records_entity_idx;
DROP INDEX IF EXISTS tuition360_student_guardians_guardian_idx;
DROP INDEX IF EXISTS tuition360_student_guardians_primary_idx;
DROP INDEX IF EXISTS tuition360_enrolments_source_screening_idx;
DROP INDEX IF EXISTS tuition360_assessment_sessions_recommendation_idx;
DROP INDEX IF EXISTS tuition360_reports_recommendation_idx;

CREATE UNIQUE INDEX tuition360_enrolments_source_screening_uq ON tuition360_enrolments(source_screening_id) WHERE source_screening_id IS NOT NULL;
CREATE UNIQUE INDEX tuition360_student_guardians_primary_uq ON tuition360_student_guardians(student_id) WHERE is_primary = 1;
CREATE UNIQUE INDEX tuition360_parent_decisions_report_guardian_uq ON tuition360_parent_decisions(report_version_id, guardian_id);
CREATE INDEX tuition360_students_school_idx ON tuition360_students(school_id);
CREATE INDEX tuition360_guardians_student_idx ON tuition360_guardians(student_id);
CREATE INDEX tuition360_student_guardians_guardian_idx ON tuition360_student_guardians(guardian_id);
CREATE INDEX tuition360_enrolments_student_idx ON tuition360_enrolments(student_id);
CREATE INDEX tuition360_enrolments_curriculum_version_idx ON tuition360_enrolments(curriculum_version_id);
CREATE INDEX tuition360_enrolments_source_screening_idx ON tuition360_enrolments(source_screening_id);
CREATE INDEX tuition360_assessment_sessions_student_idx ON tuition360_assessment_sessions(student_id);
CREATE INDEX tuition360_assessment_sessions_rubric_idx ON tuition360_assessment_sessions(rubric_version_id);
CREATE INDEX tuition360_assessment_sessions_recommendation_idx ON tuition360_assessment_sessions(recommendation_curriculum_version_id);
CREATE INDEX tuition360_reports_student_idx ON tuition360_report_versions(student_id);
CREATE INDEX tuition360_reports_recommendation_idx ON tuition360_report_versions(recommendation_curriculum_version_id);
CREATE INDEX tuition360_parent_report_access_token_idx ON tuition360_parent_report_access(token_hash);
CREATE INDEX tuition360_activity_records_entity_idx ON tuition360_activity_records(entity_id);

PRAGMA foreign_keys = ON;
SELECT * FROM pragma_foreign_key_check;
PRAGMA legacy_alter_table = OFF;
