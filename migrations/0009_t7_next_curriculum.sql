PRAGMA foreign_keys = ON;

ALTER TABLE tuition360_enrolments
  ADD COLUMN previous_enrolment_id TEXT REFERENCES tuition360_enrolments(id);
ALTER TABLE tuition360_enrolments
  ADD COLUMN source_review_id TEXT REFERENCES tuition360_reviews(id);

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
    JOIN tuition360_curriculum_versions target_version ON target_version.id = NEW.curriculum_version_id
    JOIN tuition360_curriculum_definitions target_curriculum ON target_curriculum.id = target_version.definition_id
    WHERE review.id = NEW.source_review_id
      AND NEW.status = 'enrolled'
      AND target_version.status = 'published'
      AND json_extract(target_version.payload, '$.status') = 'published'
      AND review.student_id = NEW.student_id
      AND review.enrolment_id = previous.id
      AND review.curriculum_version_id = previous.curriculum_version_id
      AND review.kind = 'final_review'
      AND review.status = 'completed'
      AND review.completed_at IS NOT NULL
      AND json_extract(review.payload, '$.completedAt') IS NOT NULL
      AND report.review_id = review.id
      AND report.session_id = review.session_id
      AND json_extract(report.payload, '$.type') = 'curriculum_completion'
      AND report.status = 'current'
      AND report.student_id = previous.student_id
      AND report.enrolment_id = previous.id
      AND report.curriculum_version_id = previous.curriculum_version_id
  )
BEGIN
  SELECT RAISE(ABORT, 'T7 next enrolment requires exact completed source provenance and published target');
END;

CREATE TRIGGER tuition360_next_enrolment_update_guard
BEFORE UPDATE OF previous_enrolment_id, source_review_id ON tuition360_enrolments
WHEN OLD.previous_enrolment_id IS NOT NEW.previous_enrolment_id
  OR OLD.source_review_id IS NOT NEW.source_review_id
BEGIN
  SELECT RAISE(ABORT, 'T7 next enrolment provenance is immutable');
END;

CREATE TRIGGER tuition360_t7_source_enrolment_update_guard
BEFORE UPDATE OF student_id, curriculum_version_id, status, payload ON tuition360_enrolments
WHEN EXISTS (
    SELECT 1
    FROM tuition360_enrolments child
    WHERE child.previous_enrolment_id = OLD.id
  )
  AND (
    OLD.student_id IS NOT NEW.student_id
    OR OLD.curriculum_version_id IS NOT NEW.curriculum_version_id
    OR OLD.status IS NOT NEW.status
    OR json_extract(OLD.payload, '$.curriculumVersionId') IS NOT json_extract(NEW.payload, '$.curriculumVersionId')
    OR json_extract(OLD.payload, '$.completedAt') IS NOT json_extract(NEW.payload, '$.completedAt')
  )
BEGIN
  SELECT RAISE(ABORT, 'T7 source enrolment provenance is immutable');
END;

CREATE TRIGGER tuition360_t7_source_review_update_guard
BEFORE UPDATE OF student_id, enrolment_id, curriculum_version_id, kind, status,
  session_id, report_version_id, completed_at, payload ON tuition360_reviews
WHEN EXISTS (
    SELECT 1
    FROM tuition360_enrolments child
    WHERE child.source_review_id = OLD.id
  )
  AND (
    OLD.student_id IS NOT NEW.student_id
    OR OLD.enrolment_id IS NOT NEW.enrolment_id
    OR OLD.curriculum_version_id IS NOT NEW.curriculum_version_id
    OR OLD.kind IS NOT NEW.kind
    OR OLD.status IS NOT NEW.status
    OR OLD.session_id IS NOT NEW.session_id
    OR OLD.report_version_id IS NOT NEW.report_version_id
    OR OLD.completed_at IS NOT NEW.completed_at
    OR json_extract(OLD.payload, '$.completedAt') IS NOT json_extract(NEW.payload, '$.completedAt')
    OR json_extract(OLD.payload, '$.reportVersionId') IS NOT json_extract(NEW.payload, '$.reportVersionId')
  )
BEGIN
  SELECT RAISE(ABORT, 'T7 source review provenance is immutable');
END;

CREATE TRIGGER tuition360_t7_source_report_delete_guard
BEFORE DELETE ON tuition360_report_versions
WHEN EXISTS (
  SELECT 1
  FROM tuition360_enrolments child
  JOIN tuition360_reviews review ON review.id = child.source_review_id
  WHERE review.report_version_id = OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'T7 source report is referenced by a next enrolment');
END;

CREATE TRIGGER tuition360_t7_source_report_update_guard
BEFORE UPDATE ON tuition360_report_versions
WHEN EXISTS (
  SELECT 1
  FROM tuition360_enrolments child
  JOIN tuition360_reviews review ON review.id = child.source_review_id
  WHERE review.report_version_id = OLD.id
)
  AND (
    OLD.school_id IS NOT NEW.school_id
    OR OLD.student_id IS NOT NEW.student_id
    OR OLD.enrolment_id IS NOT NEW.enrolment_id
    OR OLD.curriculum_version_id IS NOT NEW.curriculum_version_id
    OR OLD.session_id IS NOT NEW.session_id
    OR OLD.status IS NOT NEW.status
    OR OLD.version_number IS NOT NEW.version_number
    OR OLD.token_hash IS NOT NEW.token_hash
    OR OLD.expires_at IS NOT NEW.expires_at
    OR OLD.payload IS NOT NEW.payload
    OR OLD.recommendation_curriculum_version_id IS NOT NEW.recommendation_curriculum_version_id
    OR OLD.review_id IS NOT NEW.review_id
  )
BEGIN
  SELECT RAISE(ABORT, 'T7 source report is immutable');
END;

CREATE TRIGGER tuition360_t7_target_version_update_guard
BEFORE UPDATE OF definition_id, status, payload ON tuition360_curriculum_versions
WHEN EXISTS (
    SELECT 1
    FROM tuition360_enrolments child
    WHERE child.previous_enrolment_id IS NOT NULL
      AND child.curriculum_version_id = OLD.id
  )
  AND (
    OLD.definition_id IS NOT NEW.definition_id
    OR OLD.status IS NOT NEW.status
    OR json_extract(OLD.payload, '$.definitionId') IS NOT json_extract(NEW.payload, '$.definitionId')
    OR json_extract(OLD.payload, '$.status') IS NOT json_extract(NEW.payload, '$.status')
  )
BEGIN
  SELECT RAISE(ABORT, 'T7 target curriculum version is immutable');
END;

SELECT * FROM pragma_foreign_key_check;
