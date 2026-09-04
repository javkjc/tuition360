PRAGMA foreign_keys = ON;

ALTER TABLE tuition360_enrolments ADD COLUMN previous_enrolment_id TEXT;
ALTER TABLE tuition360_enrolments ADD COLUMN source_review_id TEXT;

CREATE UNIQUE INDEX tuition360_enrolments_previous_enrolment_uq
  ON tuition360_enrolments(previous_enrolment_id)
  WHERE previous_enrolment_id IS NOT NULL;
CREATE UNIQUE INDEX tuition360_enrolments_source_review_uq
  ON tuition360_enrolments(source_review_id)
  WHERE source_review_id IS NOT NULL;
CREATE INDEX tuition360_enrolments_previous_enrolment_idx
  ON tuition360_enrolments(previous_enrolment_id);
CREATE INDEX tuition360_enrolments_source_review_idx
  ON tuition360_enrolments(source_review_id);

CREATE TRIGGER tuition360_next_enrolment_insert_guard
BEFORE INSERT ON tuition360_enrolments
WHEN (NEW.previous_enrolment_id IS NULL) <> (NEW.source_review_id IS NULL)
  OR NEW.previous_enrolment_id = NEW.id
  OR NEW.previous_enrolment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM tuition360_enrolments previous
    WHERE previous.id = NEW.previous_enrolment_id
      AND previous.student_id = NEW.student_id
      AND previous.status = 'completed'
      AND json_extract(previous.payload, '$.completedAt') IS NOT NULL
  )
  OR NEW.source_review_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM tuition360_reviews review
    JOIN tuition360_enrolments previous ON previous.id = NEW.previous_enrolment_id
    JOIN tuition360_report_versions report ON report.id = review.report_version_id
    WHERE review.id = NEW.source_review_id
      AND review.student_id = NEW.student_id
      AND review.enrolment_id = previous.id
      AND review.curriculum_version_id = previous.curriculum_version_id
      AND review.kind = 'final_review'
      AND review.status = 'completed'
      AND report.review_id = review.id
      AND report.session_id = review.session_id
      AND json_extract(report.payload, '$.type') = 'curriculum_completion'
      AND report.status = 'current'
      AND report.student_id = previous.student_id
      AND report.enrolment_id = previous.id
      AND report.curriculum_version_id = previous.curriculum_version_id
  )
BEGIN
  SELECT RAISE(ABORT, 'T7 next enrolment requires exact completed source provenance');
END;

CREATE TRIGGER tuition360_next_enrolment_update_guard
BEFORE UPDATE OF previous_enrolment_id, source_review_id ON tuition360_enrolments
WHEN OLD.previous_enrolment_id IS NOT NEW.previous_enrolment_id
  OR OLD.source_review_id IS NOT NEW.source_review_id
BEGIN
  SELECT RAISE(ABORT, 'T7 next enrolment provenance is immutable');
END;

CREATE TRIGGER tuition360_next_enrolment_delete_guard
BEFORE DELETE ON tuition360_enrolments
WHEN EXISTS (
  SELECT 1 FROM tuition360_enrolments child
  WHERE child.previous_enrolment_id = OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'T7 completed enrolment is referenced by a next enrolment');
END;

CREATE TRIGGER tuition360_next_enrolment_review_delete_guard
BEFORE DELETE ON tuition360_reviews
WHEN EXISTS (
  SELECT 1 FROM tuition360_enrolments child
  WHERE child.source_review_id = OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'T7 source review is referenced by a next enrolment');
END;

PRAGMA foreign_key_check;
