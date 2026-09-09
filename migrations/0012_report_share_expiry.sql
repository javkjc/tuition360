PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

-- tuition360_parent_report_access is a leaf table: nothing else holds a
-- FOREIGN KEY reference to it (verified against every other migration and
-- db/schema.ts), so the plain rename-to-legacy rebuild used here is safe —
-- unlike 0011, there is no other table whose FOREIGN KEY clause could be
-- silently rewritten by the RENAME.

-- Backfill any existing NULL expires_at before the column becomes NOT NULL,
-- using the same 30-day default the application now enforces at creation.
-- Also keeps the JSON payload's $.expiresAt in agreement with the column.
UPDATE tuition360_parent_report_access
SET
  expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+30 days'),
  payload = json_set(payload, '$.expiresAt', strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+30 days'))
WHERE expires_at IS NULL;

ALTER TABLE tuition360_parent_report_access RENAME TO tuition360_parent_report_access_legacy;

CREATE TABLE tuition360_parent_report_access (
  id TEXT PRIMARY KEY NOT NULL, school_id TEXT, student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT NOT NULL REFERENCES tuition360_guardians(id), enrolment_id TEXT, definition_id TEXT,
  curriculum_version_id TEXT, assessment_version_id TEXT, rubric_version_id TEXT, lesson_template_id TEXT,
  session_id TEXT, report_version_id TEXT NOT NULL, entity_type TEXT, entity_id TEXT, teacher_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('sent','viewed','expired','revoked')), kind TEXT, version_number INTEGER,
  token_hash TEXT, expires_at TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
  FOREIGN KEY(report_version_id, student_id) REFERENCES tuition360_report_versions(id, student_id),
  FOREIGN KEY(student_id, guardian_id) REFERENCES tuition360_student_guardians(student_id, guardian_id)
);

INSERT INTO tuition360_parent_report_access SELECT * FROM tuition360_parent_report_access_legacy;
DROP TABLE tuition360_parent_report_access_legacy;

CREATE INDEX tuition360_parent_report_access_token_idx
  ON tuition360_parent_report_access(token_hash);
CREATE UNIQUE INDEX tuition360_parent_report_access_id_idx
  ON tuition360_parent_report_access(id);

PRAGMA foreign_keys = ON;
SELECT * FROM pragma_foreign_key_check;
