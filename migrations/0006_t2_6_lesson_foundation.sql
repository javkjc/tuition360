PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

INSERT INTO tuition360_schools (id, payload, updated_at)
SELECT NULL, '', ''
WHERE EXISTS (
  SELECT 1 FROM tuition360_lesson_templates template
  WHERE template.curriculum_version_id IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM tuition360_curriculum_versions version
       WHERE version.id = template.curriculum_version_id
     )
     OR json_type(template.payload, '$.order') <> 'integer'
     OR json_extract(template.payload, '$.order') < 1
  UNION ALL
  SELECT 1 FROM tuition360_lesson_sessions session
  WHERE session.enrolment_id IS NULL
     OR session.student_id IS NULL
     OR session.lesson_template_id IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM tuition360_enrolments enrolment
       WHERE enrolment.id = session.enrolment_id
         AND enrolment.student_id = session.student_id
     )
     OR NOT EXISTS (
       SELECT 1 FROM tuition360_students student
       WHERE student.id = session.student_id
     )
     OR NOT EXISTS (
       SELECT 1 FROM tuition360_lesson_templates template
       WHERE template.id = session.lesson_template_id
     )
     OR json_type(session.payload, '$.lessonOrder') <> 'integer'
     OR json_extract(session.payload, '$.lessonOrder') < 1
     OR session.status NOT IN ('upcoming', 'current', 'completed')
  UNION ALL
  SELECT 1 FROM tuition360_reviews review
  WHERE review.enrolment_id IS NULL
     OR review.student_id IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM tuition360_enrolments enrolment
       WHERE enrolment.id = review.enrolment_id
         AND enrolment.student_id = review.student_id
     )
     OR review.kind NOT IN ('mid_review', 'final_review')
     OR review.status NOT IN ('scheduled', 'due', 'completed')
     OR json_type(review.payload, '$.dueAfterLessonOrder') <> 'integer'
     OR json_extract(review.payload, '$.dueAfterLessonOrder') < 1
  UNION ALL
  SELECT 1 FROM tuition360_lesson_templates
    GROUP BY curriculum_version_id, json_extract(payload, '$.order')
    HAVING COUNT(*) > 1
  UNION ALL
  SELECT 1 FROM tuition360_lesson_sessions
    GROUP BY enrolment_id, json_extract(payload, '$.lessonOrder')
    HAVING COUNT(*) > 1
);

DROP INDEX IF EXISTS tuition360_lesson_templates_id_idx;
DROP INDEX IF EXISTS tuition360_lesson_sessions_id_idx;
DROP INDEX IF EXISTS tuition360_lesson_sessions_enrolment_idx;
DROP INDEX IF EXISTS tuition360_reviews_id_idx;

ALTER TABLE tuition360_lesson_templates RENAME TO tuition360_lesson_templates_legacy;
ALTER TABLE tuition360_lesson_sessions RENAME TO tuition360_lesson_sessions_legacy;
ALTER TABLE tuition360_reviews RENAME TO tuition360_reviews_legacy;

CREATE UNIQUE INDEX IF NOT EXISTS tuition360_enrolments_id_student_uq
  ON tuition360_enrolments(id, student_id);

CREATE TABLE tuition360_lesson_templates (
  id TEXT PRIMARY KEY NOT NULL,
  school_id TEXT,
  student_id TEXT,
  guardian_id TEXT,
  enrolment_id TEXT,
  definition_id TEXT,
  curriculum_version_id TEXT NOT NULL REFERENCES tuition360_curriculum_versions(id),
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

CREATE TABLE tuition360_lesson_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  school_id TEXT,
  student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT,
  enrolment_id TEXT NOT NULL REFERENCES tuition360_enrolments(id),
  definition_id TEXT,
  curriculum_version_id TEXT,
  assessment_version_id TEXT,
  rubric_version_id TEXT,
  lesson_template_id TEXT NOT NULL REFERENCES tuition360_lesson_templates(id),
  session_id TEXT,
  report_version_id TEXT,
  entity_type TEXT,
  entity_id TEXT,
  teacher_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('upcoming', 'current', 'completed')),
  kind TEXT,
  version_number INTEGER,
  token_hash TEXT,
  expires_at TEXT,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(enrolment_id, student_id)
    REFERENCES tuition360_enrolments(id, student_id)
);

CREATE TABLE tuition360_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  school_id TEXT,
  student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT,
  enrolment_id TEXT NOT NULL REFERENCES tuition360_enrolments(id),
  definition_id TEXT,
  curriculum_version_id TEXT,
  assessment_version_id TEXT,
  rubric_version_id TEXT,
  lesson_template_id TEXT,
  session_id TEXT REFERENCES tuition360_assessment_sessions(id),
  report_version_id TEXT,
  entity_type TEXT,
  entity_id TEXT,
  teacher_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('scheduled', 'due', 'completed')),
  kind TEXT NOT NULL CHECK(kind IN ('mid_review', 'final_review')),
  version_number INTEGER,
  token_hash TEXT,
  expires_at TEXT,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(enrolment_id, student_id)
    REFERENCES tuition360_enrolments(id, student_id)
);

INSERT INTO tuition360_lesson_templates (
  id, school_id, student_id, guardian_id, enrolment_id, definition_id,
  curriculum_version_id, assessment_version_id, rubric_version_id,
  lesson_template_id, session_id, report_version_id, entity_type, entity_id,
  teacher_id, status, kind, version_number, token_hash, expires_at, payload,
  updated_at
)
SELECT id, school_id, student_id, guardian_id, enrolment_id, definition_id,
  curriculum_version_id, assessment_version_id, rubric_version_id,
  lesson_template_id, session_id, report_version_id, entity_type, entity_id,
  teacher_id, status, kind, version_number, token_hash, expires_at, payload,
  updated_at
FROM tuition360_lesson_templates_legacy;

INSERT INTO tuition360_lesson_sessions (
  id, school_id, student_id, guardian_id, enrolment_id, definition_id,
  curriculum_version_id, assessment_version_id, rubric_version_id,
  lesson_template_id, session_id, report_version_id, entity_type, entity_id,
  teacher_id, status, kind, version_number, token_hash, expires_at, payload,
  updated_at
)
SELECT id, school_id, student_id, guardian_id, enrolment_id, definition_id,
  curriculum_version_id, assessment_version_id, rubric_version_id,
  lesson_template_id, session_id, report_version_id, entity_type, entity_id,
  teacher_id, status, kind, version_number, token_hash, expires_at, payload,
  updated_at
FROM tuition360_lesson_sessions_legacy;

INSERT INTO tuition360_reviews (
  id, school_id, student_id, guardian_id, enrolment_id, definition_id,
  curriculum_version_id, assessment_version_id, rubric_version_id,
  lesson_template_id, session_id, report_version_id, entity_type, entity_id,
  teacher_id, status, kind, version_number, token_hash, expires_at, payload,
  updated_at
)
SELECT id, school_id, student_id, guardian_id, enrolment_id, definition_id,
  curriculum_version_id, assessment_version_id, rubric_version_id,
  lesson_template_id, session_id, report_version_id, entity_type, entity_id,
  teacher_id, status, kind, version_number, token_hash, expires_at, payload,
  updated_at
FROM tuition360_reviews_legacy;

DROP TABLE tuition360_reviews_legacy;
DROP TABLE tuition360_lesson_sessions_legacy;
DROP TABLE tuition360_lesson_templates_legacy;

CREATE UNIQUE INDEX tuition360_lesson_templates_version_order_uq
  ON tuition360_lesson_templates(curriculum_version_id, json_extract(payload, '$.order'));
CREATE UNIQUE INDEX tuition360_lesson_sessions_enrolment_order_uq
  ON tuition360_lesson_sessions(enrolment_id, json_extract(payload, '$.lessonOrder'));
CREATE INDEX tuition360_lesson_templates_curriculum_idx
  ON tuition360_lesson_templates(curriculum_version_id, json_extract(payload, '$.order'));
CREATE INDEX tuition360_lesson_sessions_enrolment_idx
  ON tuition360_lesson_sessions(enrolment_id);
CREATE INDEX tuition360_lesson_sessions_student_idx
  ON tuition360_lesson_sessions(student_id);
CREATE INDEX tuition360_reviews_enrolment_idx
  ON tuition360_reviews(enrolment_id);

INSERT INTO tuition360_schools (id, payload, updated_at)
SELECT NULL, '', ''
WHERE EXISTS (SELECT 1 FROM pragma_foreign_key_check);

PRAGMA foreign_keys = ON;
SELECT * FROM pragma_foreign_key_check;
