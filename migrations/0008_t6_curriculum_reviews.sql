PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

ALTER TABLE tuition360_reviews RENAME TO tuition360_reviews_legacy;

CREATE TABLE tuition360_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  school_id TEXT,
  student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  guardian_id TEXT,
  enrolment_id TEXT NOT NULL REFERENCES tuition360_enrolments(id),
  definition_id TEXT,
  curriculum_version_id TEXT NOT NULL REFERENCES tuition360_curriculum_versions(id),
  assessment_version_id TEXT,
  rubric_version_id TEXT,
  lesson_template_id TEXT,
  session_id TEXT REFERENCES tuition360_assessment_sessions(id),
  report_version_id TEXT,
  entity_type TEXT,
  entity_id TEXT,
  teacher_id TEXT,
  reviewer_id TEXT NOT NULL REFERENCES tuition360_staff_users(id),
  status TEXT NOT NULL CHECK(status IN ('scheduled', 'due', 'in_progress', 'completed')),
  kind TEXT NOT NULL CHECK(kind IN ('mid_review', 'final_review')),
  version_number INTEGER,
  token_hash TEXT,
  expires_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
  created_at TEXT NOT NULL,
  completed_at TEXT,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(id, student_id),
  FOREIGN KEY(enrolment_id, student_id) REFERENCES tuition360_enrolments(id, student_id),
  CHECK((status = 'completed' AND completed_at IS NOT NULL) OR (status <> 'completed' AND completed_at IS NULL))
);

INSERT INTO tuition360_reviews (
  id, school_id, student_id, guardian_id, enrolment_id, definition_id,
  curriculum_version_id, assessment_version_id, rubric_version_id,
  lesson_template_id, session_id, report_version_id, entity_type, entity_id,
  teacher_id, reviewer_id, status, kind, version_number, token_hash,
  expires_at, revision, created_at, completed_at, payload, updated_at
)
SELECT
  review.id, review.school_id, review.student_id, review.guardian_id, review.enrolment_id, review.definition_id,
  COALESCE(review.curriculum_version_id, enrolment.curriculum_version_id), review.assessment_version_id, review.rubric_version_id,
  review.lesson_template_id, review.session_id, review.report_version_id, review.entity_type, review.entity_id,
  review.teacher_id, COALESCE(review.teacher_id, enrolment.teacher_id), review.status, review.kind, review.version_number,
  review.token_hash, review.expires_at, 1,
  COALESCE(json_extract(review.payload, '$.createdAt'), review.updated_at),
  CASE WHEN review.status = 'completed' THEN COALESCE(json_extract(review.payload, '$.completedAt'), review.updated_at) ELSE NULL END,
  review.payload, review.updated_at
FROM tuition360_reviews_legacy review
JOIN tuition360_enrolments enrolment ON enrolment.id = review.enrolment_id;

DROP TABLE tuition360_reviews_legacy;

CREATE UNIQUE INDEX tuition360_reviews_final_enrolment_uq
  ON tuition360_reviews(enrolment_id)
  WHERE kind = 'final_review';
CREATE INDEX tuition360_reviews_student_status_idx
  ON tuition360_reviews(student_id, status);
CREATE INDEX tuition360_reviews_enrolment_status_idx
  ON tuition360_reviews(enrolment_id, status);

ALTER TABLE tuition360_report_versions ADD COLUMN review_id TEXT REFERENCES tuition360_reviews(id);

UPDATE tuition360_report_versions
SET curriculum_version_id = (
  SELECT enrolment.curriculum_version_id
  FROM tuition360_enrolments enrolment
  WHERE enrolment.id = tuition360_report_versions.enrolment_id
    AND enrolment.student_id = tuition360_report_versions.student_id
)
WHERE enrolment_id IS NOT NULL AND curriculum_version_id IS NULL;

CREATE TABLE t6_curriculum_provenance_check (id INTEGER NOT NULL);
CREATE TRIGGER t6_curriculum_provenance_guard
BEFORE INSERT ON t6_curriculum_provenance_check
WHEN EXISTS (
  SELECT 1
  FROM tuition360_report_versions target
  WHERE json_extract(target.payload, '$.type') = 'curriculum_completion'
    AND (
      (
        target.review_id IS NULL
        AND (
          SELECT COUNT(*)
          FROM tuition360_reviews review
          WHERE review.kind = 'final_review'
            AND review.status = 'completed'
            AND review.session_id = target.session_id
            AND review.enrolment_id = target.enrolment_id
            AND review.student_id = target.student_id
            AND review.curriculum_version_id = target.curriculum_version_id
        ) <> 1
      )
      OR (
        target.review_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM tuition360_reviews review
          WHERE review.id = target.review_id
            AND review.kind = 'final_review'
            AND review.status = 'completed'
            AND review.session_id = target.session_id
            AND review.enrolment_id = target.enrolment_id
            AND review.student_id = target.student_id
            AND review.curriculum_version_id = target.curriculum_version_id
        )
      )
    )
)
BEGIN
  SELECT RAISE(ABORT, 'T6 migration: ambiguous or unmatched curriculum completion report provenance');
END;

INSERT INTO t6_curriculum_provenance_check (id) VALUES (1);
DROP TRIGGER t6_curriculum_provenance_guard;
DROP TABLE t6_curriculum_provenance_check;

UPDATE tuition360_report_versions AS target
SET review_id = (
  SELECT review.id
  FROM tuition360_reviews review
  WHERE review.kind = 'final_review'
    AND review.status = 'completed'
    AND review.session_id = target.session_id
    AND review.enrolment_id = target.enrolment_id
    AND review.student_id = target.student_id
    AND review.curriculum_version_id = target.curriculum_version_id
)
WHERE json_extract(target.payload, '$.type') = 'curriculum_completion'
  AND target.review_id IS NULL;

UPDATE tuition360_reviews
SET report_version_id = (
  SELECT report.id
  FROM tuition360_report_versions report
  WHERE report.review_id = tuition360_reviews.id
  ORDER BY report.version_number DESC, json_extract(report.payload, '$.publishedAt') DESC
  LIMIT 1
)
WHERE report_version_id IS NULL;

CREATE INDEX tuition360_reviews_report_idx
  ON tuition360_reviews(report_version_id);
CREATE INDEX tuition360_reports_review_idx
  ON tuition360_report_versions(review_id);
CREATE UNIQUE INDEX tuition360_reports_review_version_uq
  ON tuition360_report_versions(review_id, version_number)
  WHERE review_id IS NOT NULL;
CREATE UNIQUE INDEX tuition360_reports_review_current_uq
  ON tuition360_report_versions(review_id)
  WHERE review_id IS NOT NULL AND status = 'current';

CREATE TRIGGER tuition360_curriculum_completion_report_guard
BEFORE INSERT ON tuition360_report_versions
WHEN json_extract(NEW.payload, '$.type') = 'curriculum_completion'
  AND NOT EXISTS (
    SELECT 1
    FROM tuition360_reviews review
    WHERE review.id = NEW.review_id
      AND review.kind = 'final_review'
      AND review.status = 'completed'
      AND review.session_id = NEW.session_id
      AND review.enrolment_id = NEW.enrolment_id
      AND review.student_id = NEW.student_id
      AND review.curriculum_version_id = NEW.curriculum_version_id
  )
BEGIN
  SELECT RAISE(ABORT, 'Curriculum completion report requires exact final review provenance');
END;

CREATE TRIGGER tuition360_curriculum_completion_report_update_guard
BEFORE UPDATE ON tuition360_report_versions
WHEN json_extract(NEW.payload, '$.type') = 'curriculum_completion'
  AND NOT EXISTS (
    SELECT 1
    FROM tuition360_reviews review
    WHERE review.id = NEW.review_id
      AND review.kind = 'final_review'
      AND review.status = 'completed'
      AND review.session_id = NEW.session_id
      AND review.enrolment_id = NEW.enrolment_id
      AND review.student_id = NEW.student_id
      AND review.curriculum_version_id = NEW.curriculum_version_id
  )
BEGIN
  SELECT RAISE(ABORT, 'Curriculum completion report requires exact final review provenance');
END;

PRAGMA foreign_keys = ON;
SELECT * FROM pragma_foreign_key_check;
