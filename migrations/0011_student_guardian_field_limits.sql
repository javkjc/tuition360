PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

INSERT INTO tuition360_schools (id, payload, updated_at)
SELECT NULL, '', ''
WHERE EXISTS (
  SELECT 1 FROM tuition360_students
    WHERE length(json_extract(payload, '$.name')) > 160
       OR length(json_extract(payload, '$.schoolLevel')) > 80
       OR length(json_extract(payload, '$.notes')) > 4000
  UNION ALL
  SELECT 1 FROM tuition360_guardians
    WHERE length(json_extract(payload, '$.name')) > 160
       OR length(json_extract(payload, '$.relationship')) > 120
       OR length(json_extract(payload, '$.email')) > 254
       OR length(json_extract(payload, '$.phone')) > 32
);

-- Rebuilt via drop-then-rename-in rather than the usual rename-to-legacy
-- dance: tuition360_students/tuition360_guardians are the *parent* side of
-- foreign keys held by nearly every other table (enrolments, sessions,
-- lessons, take-home assignments, reviews, reports, parent access/decisions,
-- activity records, student_guardians). Renaming a referenced table updates
-- every other table's FOREIGN KEY clause to the new name; since this
-- migration only rebuilds these two tables (not everything that references
-- them), renaming them to "_legacy" would leave those other tables
-- permanently pointing at a name this migration then drops. Building the
-- replacement under a throwaway name and renaming *that* into place instead
-- never touches a name anything else references, so every other table's
-- existing (unchanged) FOREIGN KEY clause resolves correctly again the
-- moment a real table exists under the original name.

CREATE TABLE tuition360_students_v2 (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT NOT NULL REFERENCES tuition360_schools(id),
  student_id TEXT, guardian_id TEXT, enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT,
  lesson_template_id TEXT, session_id TEXT, report_version_id TEXT, entity_type TEXT,
  entity_id TEXT, teacher_id TEXT NOT NULL REFERENCES tuition360_staff_users(id),
  status TEXT NOT NULL CHECK(status IN ('active','awaiting_action','completed')),
  kind TEXT, version_number INTEGER, token_hash TEXT, expires_at TEXT,
  payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK(length(json_extract(payload, '$.name')) <= 160),
  CHECK(length(json_extract(payload, '$.schoolLevel')) <= 80),
  CHECK(length(json_extract(payload, '$.notes')) <= 4000)
);
INSERT INTO tuition360_students_v2 SELECT * FROM tuition360_students;
DROP TABLE tuition360_students;
ALTER TABLE tuition360_students_v2 RENAME TO tuition360_students;
CREATE INDEX tuition360_students_school_idx ON tuition360_students(school_id);

CREATE TABLE tuition360_guardians_v2 (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT REFERENCES tuition360_students(id),
  guardian_id TEXT, enrolment_id TEXT, definition_id TEXT, curriculum_version_id TEXT,
  assessment_version_id TEXT, rubric_version_id TEXT, lesson_template_id TEXT,
  session_id TEXT, report_version_id TEXT, entity_type TEXT, entity_id TEXT, teacher_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('active','pending_verification','revoked')),
  kind TEXT, version_number INTEGER, token_hash TEXT, expires_at TEXT,
  payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK(length(json_extract(payload, '$.name')) <= 160),
  CHECK(length(json_extract(payload, '$.relationship')) <= 120),
  CHECK(length(json_extract(payload, '$.email')) <= 254),
  CHECK(length(json_extract(payload, '$.phone')) <= 32)
);
INSERT INTO tuition360_guardians_v2 SELECT * FROM tuition360_guardians;
DROP TABLE tuition360_guardians;
ALTER TABLE tuition360_guardians_v2 RENAME TO tuition360_guardians;
CREATE INDEX tuition360_guardians_student_idx ON tuition360_guardians(student_id);

INSERT INTO tuition360_schools (id, payload, updated_at)
SELECT NULL, '', ''
WHERE EXISTS (SELECT 1 FROM pragma_foreign_key_check);

PRAGMA foreign_keys = ON;
SELECT * FROM pragma_foreign_key_check;
