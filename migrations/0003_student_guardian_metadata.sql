ALTER TABLE tuition360_student_guardians ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tuition360_student_guardians ADD COLUMN created_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';

CREATE INDEX IF NOT EXISTS tuition360_student_guardians_guardian_idx
  ON tuition360_student_guardians(guardian_id);

CREATE INDEX IF NOT EXISTS tuition360_student_guardians_primary_idx
  ON tuition360_student_guardians(student_id, is_primary);
