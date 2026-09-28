-- E1 (flexible enrolment relationships) — additive pre-publication migration.
-- Additive-only. Deliberately does NOT touch, rebuild, or recreate
-- tuition360_enrolments' existing structure — the opposite shape from
-- migration 0011's rebuild-with-live-FK-references failure pattern
-- (docs/M1_MIGRATION_0011_FORENSICS.md §1.2). Guards use triggers, not
-- ALTER-added multi-column CHECK constraints, mirroring 0009's established
-- pattern (SQLite ALTER TABLE ADD COLUMN cannot add a CHECK referencing
-- other columns; this repo already solves that with triggers, not rebuilds).
--
-- Migration 0011 is published historical migration history and is not edited.
-- Its hosted reconciliation was completed on 2026-09-26 using product-owner-
-- supplied staging evidence. This migration has not been applied remotely;
-- staging application remains gated on this final local pre-publication audit.

PRAGMA foreign_keys = ON;

-- Historical preflight runs before any enrolment row is changed. H2-A records
-- one supported legacy shape: sourceScreeningId survived in the enrolment JSON
-- before 0004 added source_screening_id, while the completed same-student
-- screening's canonical recommendationCurriculumVersionId also survived only
-- in JSON. The canonical key is required and is the only source used; the
-- unverified recommendedCurriculumVersionId alias is never a fallback. Accept
-- and normalize only single-sided NULL/value pairs after validating lineage.
-- Conflicting values, wrong JSON types, ambiguous duplicates, and missing or
-- cross-student screening evidence fail closed for an operator to investigate.
DROP TRIGGER IF EXISTS tuition360_e1_legacy_preflight_guard;
CREATE TRIGGER tuition360_e1_legacy_preflight_guard
BEFORE UPDATE OF updated_at ON tuition360_enrolments
BEGIN
  SELECT CASE WHEN
    CASE WHEN json_valid(NEW.payload) THEN json_type(NEW.payload) <> 'object' ELSE 1 END
  THEN RAISE(ABORT, 'E1 0016 preflight: enrolment payload must be a valid JSON object') END;

  SELECT CASE WHEN COALESCE(
    json_type(NEW.payload, '$.sourceScreeningId') NOT IN ('null', 'text'), 0
  )
  THEN RAISE(ABORT, 'E1 0016 preflight: sourceScreeningId must be a JSON string or null') END;

  SELECT CASE WHEN NEW.source_screening_id IS NOT NULL
    AND json_type(NEW.payload, '$.sourceScreeningId') = 'text'
    AND json_extract(NEW.payload, '$.sourceScreeningId') IS NOT NEW.source_screening_id
  THEN RAISE(ABORT, 'E1 0016 preflight: screening provenance representations conflict') END;

  SELECT CASE WHEN (
    CASE WHEN NEW.source_screening_id IS NOT NULL
      THEN NEW.source_screening_id
      WHEN json_type(NEW.payload, '$.sourceScreeningId') = 'text'
      THEN json_extract(NEW.payload, '$.sourceScreeningId')
    END
  ) IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM tuition360_assessment_sessions screening
      WHERE screening.id = CASE WHEN NEW.source_screening_id IS NOT NULL
        THEN NEW.source_screening_id
        ELSE json_extract(NEW.payload, '$.sourceScreeningId')
      END
        AND screening.student_id = NEW.student_id
        AND screening.kind = 'screening'
        AND screening.status = 'completed'
        AND CASE WHEN json_valid(screening.payload) THEN
          CASE
            WHEN json_type(screening.payload) <> 'object' THEN 0
            WHEN COALESCE(json_type(screening.payload, '$.recommendationCurriculumVersionId') <> 'text', 1) THEN 0
            WHEN json_type(screening.payload, '$.recommendedCurriculumVersionId') IS NOT NULL
              AND (
                json_type(screening.payload, '$.recommendedCurriculumVersionId') <> 'text'
                OR json_extract(screening.payload, '$.recommendedCurriculumVersionId')
                  IS NOT json_extract(screening.payload, '$.recommendationCurriculumVersionId')
              ) THEN 0
            WHEN json_extract(screening.payload, '$.recommendationCurriculumVersionId') IS NOT NEW.curriculum_version_id THEN 0
            WHEN screening.recommendation_curriculum_version_id IS NOT NULL
              AND screening.recommendation_curriculum_version_id IS NOT
                json_extract(screening.payload, '$.recommendationCurriculumVersionId') THEN 0
            ELSE 1
          END
        ELSE 0 END
    )
  THEN RAISE(ABORT, 'E1 0016 preflight: screening provenance is ambiguous or invalid') END;

  SELECT CASE WHEN (NEW.source_screening_id IS NOT NULL OR
      json_type(NEW.payload, '$.sourceScreeningId') = 'text')
    AND EXISTS (
      SELECT 1
      FROM tuition360_enrolments other
      WHERE other.id <> NEW.id
        AND CASE
          WHEN other.source_screening_id IS NOT NULL THEN other.source_screening_id
          WHEN CASE WHEN json_valid(other.payload)
              THEN json_type(other.payload) = 'object'
                AND json_type(other.payload, '$.sourceScreeningId') = 'text'
              ELSE 0
            END
          THEN json_extract(other.payload, '$.sourceScreeningId')
          ELSE NULL
        END = CASE WHEN NEW.source_screening_id IS NOT NULL
          THEN NEW.source_screening_id
          ELSE json_extract(NEW.payload, '$.sourceScreeningId')
        END
    )
  THEN RAISE(ABORT, 'E1 0016 preflight: screening provenance is ambiguous or invalid') END;
END;

-- A no-op update invokes the row preflight without changing application data.
-- In particular, malformed payloads fail before relationship backfill calls
-- json_set(), with an actionable migration-specific diagnostic.
UPDATE tuition360_enrolments SET updated_at = updated_at;
DROP TRIGGER tuition360_e1_legacy_preflight_guard;

-- Reconcile only proven one-sided legacy omissions. The matching lineage was
-- checked above against the completed same-student screening and its effective
-- curriculum recommendation. Conflicting non-NULL values are never guessed.
UPDATE tuition360_enrolments
  SET source_screening_id = CASE
        WHEN source_screening_id IS NULL
          AND json_type(payload, '$.sourceScreeningId') = 'text'
        THEN json_extract(payload, '$.sourceScreeningId')
        ELSE source_screening_id
      END,
      payload = CASE
        WHEN source_screening_id IS NOT NULL
          AND json_type(payload, '$.sourceScreeningId') IS NOT 'text'
        THEN json_set(payload, '$.sourceScreeningId', source_screening_id)
        ELSE payload
      END
  WHERE (source_screening_id IS NULL AND json_type(payload, '$.sourceScreeningId') = 'text')
     OR (source_screening_id IS NOT NULL AND json_type(payload, '$.sourceScreeningId') IS NOT 'text');

ALTER TABLE tuition360_enrolments
  ADD COLUMN relationship_type TEXT NOT NULL DEFAULT 'independent'
    CHECK (relationship_type IN ('independent', 'progression'));
ALTER TABLE tuition360_enrolments
  ADD COLUMN predecessor_enrolment_id TEXT REFERENCES tuition360_enrolments(id);
-- Delivery evidence must outlive mutable lesson rows and enrolment status
-- changes such as cancellation. This is internal lifecycle metadata, not a
-- product relationship field.
ALTER TABLE tuition360_enrolments
  ADD COLUMN delivery_started_at TEXT;

UPDATE tuition360_enrolments
  SET delivery_started_at = COALESCE(
    (
      SELECT json_extract(activity.payload, '$.occurredAt')
      FROM tuition360_activity_records activity
      WHERE activity.entity_type = 'enrolment'
        AND activity.entity_id = tuition360_enrolments.id
        AND activity.student_id = tuition360_enrolments.student_id
        AND CASE WHEN json_valid(activity.payload) THEN
          json_extract(activity.payload, '$.entityType') = 'enrolment'
          AND json_extract(activity.payload, '$.entityId') = tuition360_enrolments.id
          AND json_extract(activity.payload, '$.studentId') = tuition360_enrolments.student_id
          AND json_extract(activity.payload, '$.type') = 'enrolment_created'
          AND json_extract(activity.payload, '$.summary') = 'Curriculum delivery started'
          AND json_type(activity.payload, '$.occurredAt') = 'text'
          AND NULLIF(trim(json_extract(activity.payload, '$.occurredAt')), '') IS NOT NULL
        ELSE 0 END
      ORDER BY json_extract(activity.payload, '$.occurredAt'), activity.id
      LIMIT 1
    ),
    updated_at,
    CURRENT_TIMESTAMP
  )
  WHERE status IN ('in_progress', 'completed')
    OR EXISTS (
      SELECT 1 FROM tuition360_lesson_sessions session
      WHERE session.enrolment_id = tuition360_enrolments.id
    )
    OR EXISTS (
      SELECT 1 FROM tuition360_activity_records activity
      WHERE activity.entity_type = 'enrolment'
        AND activity.entity_id = tuition360_enrolments.id
        AND activity.student_id = tuition360_enrolments.student_id
        AND CASE WHEN json_valid(activity.payload) THEN
          json_extract(activity.payload, '$.entityType') = 'enrolment'
          AND json_extract(activity.payload, '$.entityId') = tuition360_enrolments.id
          AND json_extract(activity.payload, '$.studentId') = tuition360_enrolments.student_id
          AND json_extract(activity.payload, '$.type') = 'enrolment_created'
          AND json_extract(activity.payload, '$.summary') = 'Curriculum delivery started'
        ELSE 0 END
    );

-- Legacy-data backfill (E1A §10): a total, unambiguous function of data that
-- already exists — a row that already names a predecessor via the existing
-- next-curriculum provenance column is a progression successor; every other
-- row is independent. Not an inference: the existing
-- tuition360_enrolments_next_provenance_check pairing already guarantees
-- these are the only two shapes. Both the flat SQL columns and the JSON
-- payload blob (the application's actual round-trip source of truth, see
-- worker/repositories/d1-edutrack-repository.ts parseEnrolment) are updated
-- together so existing rows read back consistently through the repository.
UPDATE tuition360_enrolments
  SET relationship_type = 'progression',
      predecessor_enrolment_id = previous_enrolment_id,
      payload = json_set(
        json_set(payload, '$.relationshipType', 'progression'),
        '$.predecessorEnrolmentId', previous_enrolment_id
      )
  WHERE previous_enrolment_id IS NOT NULL;

UPDATE tuition360_enrolments
  SET payload = json_set(
        json_set(payload, '$.relationshipType', 'independent'),
        '$.predecessorEnrolmentId', NULL
      )
  WHERE previous_enrolment_id IS NULL;

CREATE UNIQUE INDEX tuition360_enrolments_predecessor_enrolment_uq
  ON tuition360_enrolments(predecessor_enrolment_id)
  WHERE predecessor_enrolment_id IS NOT NULL;
CREATE INDEX tuition360_enrolments_predecessor_enrolment_idx
  ON tuition360_enrolments(predecessor_enrolment_id);

-- Insert-time invariants (E1A §11): relationship_type/predecessor_enrolment_id
-- must be paired consistently; self-reference is impossible; a predecessor
-- must already exist; a predecessor may only ever belong to the same student;
-- legacy provenance and the repository round-trip payload must agree with the
-- normalized student/provenance/E1 fields. The migration backfill and
-- repository compatibility writes materialize both E1 payload fields for
-- every row.
CREATE TRIGGER tuition360_e1_relationship_insert_guard
BEFORE INSERT ON tuition360_enrolments
WHEN (NEW.relationship_type = 'independent' AND NEW.predecessor_enrolment_id IS NOT NULL)
  OR (NEW.relationship_type = 'progression' AND NEW.predecessor_enrolment_id IS NULL)
  OR NEW.predecessor_enrolment_id = NEW.id
  OR (NEW.predecessor_enrolment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM tuition360_enrolments predecessor
    WHERE predecessor.id = NEW.predecessor_enrolment_id
      AND predecessor.student_id = NEW.student_id
  ))
  OR EXISTS (
    WITH RECURSIVE reachable(id) AS (
      SELECT NEW.predecessor_enrolment_id
      UNION
      SELECT enrolment.predecessor_enrolment_id
      FROM tuition360_enrolments enrolment
      JOIN reachable ON enrolment.id = reachable.id
      WHERE enrolment.predecessor_enrolment_id IS NOT NULL
    )
    SELECT 1 FROM reachable WHERE id = NEW.id
  )
  OR (NEW.previous_enrolment_id IS NOT NULL AND (
    NEW.relationship_type <> 'progression'
    OR NEW.predecessor_enrolment_id IS NOT NEW.previous_enrolment_id
  ))
  OR json_extract(NEW.payload, '$.studentId') IS NOT NEW.student_id
  OR json_extract(NEW.payload, '$.sourceScreeningId') IS NOT NEW.source_screening_id
  OR json_extract(NEW.payload, '$.previousEnrolmentId') IS NOT NEW.previous_enrolment_id
  OR json_extract(NEW.payload, '$.sourceReviewId') IS NOT NEW.source_review_id
  OR json_extract(NEW.payload, '$.relationshipType') IS NOT NEW.relationship_type
  OR json_extract(NEW.payload, '$.predecessorEnrolmentId') IS NOT NEW.predecessor_enrolment_id
  OR (NEW.source_screening_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM tuition360_assessment_sessions screening
    WHERE screening.id = NEW.source_screening_id
      AND screening.student_id = NEW.student_id
      AND screening.kind = 'screening'
      AND screening.status = 'completed'
      AND CASE WHEN json_valid(screening.payload) THEN
        CASE WHEN json_type(screening.payload) = 'object'
          THEN json_type(screening.payload, '$.recommendationCurriculumVersionId') = 'text'
            AND json_extract(screening.payload, '$.recommendationCurriculumVersionId') = NEW.curriculum_version_id
            AND json_type(NEW.payload, '$.curriculumVersionId') = 'text'
            AND json_extract(NEW.payload, '$.curriculumVersionId') = NEW.curriculum_version_id
            AND (screening.recommendation_curriculum_version_id IS NULL
              OR screening.recommendation_curriculum_version_id =
                json_extract(screening.payload, '$.recommendationCurriculumVersionId'))
          ELSE 0
        END
      ELSE 0 END
  ))
BEGIN
  SELECT RAISE(ABORT, 'E1 enrolment relationship invariant violated');
END;

-- INSERT OR REPLACE and other unique-key replacement paths enter through
-- BEFORE INSERT, not the UPDATE guards. Emulate the UPDATE-only protections
-- against the existing row before SQLite can remove it.
CREATE TRIGGER tuition360_e1_relationship_replace_guard
BEFORE INSERT ON tuition360_enrolments
WHEN EXISTS (
  SELECT 1
  FROM tuition360_enrolments existing
  WHERE existing.id = NEW.id
    AND (
      (existing.delivery_started_at IS NOT NULL
        AND existing.delivery_started_at IS NOT NEW.delivery_started_at)
      OR existing.source_screening_id IS NOT NEW.source_screening_id
      OR json_extract(existing.payload, '$.sourceScreeningId') IS NOT json_extract(NEW.payload, '$.sourceScreeningId')
      OR existing.previous_enrolment_id IS NOT NEW.previous_enrolment_id
      OR existing.source_review_id IS NOT NEW.source_review_id
      OR json_extract(existing.payload, '$.previousEnrolmentId') IS NOT json_extract(NEW.payload, '$.previousEnrolmentId')
      OR json_extract(existing.payload, '$.sourceReviewId') IS NOT json_extract(NEW.payload, '$.sourceReviewId')
      OR (existing.delivery_started_at IS NOT NULL AND (
        existing.student_id IS NOT NEW.student_id
        OR existing.relationship_type IS NOT NEW.relationship_type
        OR existing.predecessor_enrolment_id IS NOT NEW.predecessor_enrolment_id
        OR json_extract(existing.payload, '$.studentId') IS NOT json_extract(NEW.payload, '$.studentId')
        OR json_extract(existing.payload, '$.relationshipType') IS NOT json_extract(NEW.payload, '$.relationshipType')
        OR json_extract(existing.payload, '$.predecessorEnrolmentId') IS NOT json_extract(NEW.payload, '$.predecessorEnrolmentId')
        OR json_extract(existing.payload, '$.previousEnrolmentId') IS NOT json_extract(NEW.payload, '$.previousEnrolmentId')
        OR json_extract(existing.payload, '$.sourceReviewId') IS NOT json_extract(NEW.payload, '$.sourceReviewId')
      ))
      OR EXISTS (
        SELECT 1
        FROM tuition360_enrolments child
        WHERE child.previous_enrolment_id = existing.id
          AND (
            existing.student_id IS NOT NEW.student_id
            OR existing.curriculum_version_id IS NOT NEW.curriculum_version_id
            OR existing.status IS NOT NEW.status
            OR json_extract(existing.payload, '$.curriculumVersionId') IS NOT json_extract(NEW.payload, '$.curriculumVersionId')
            OR json_extract(existing.payload, '$.completedAt') IS NOT json_extract(NEW.payload, '$.completedAt')
          )
      )
    )
)
OR (NEW.predecessor_enrolment_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM tuition360_enrolments conflict
  WHERE conflict.id <> NEW.id
    AND conflict.predecessor_enrolment_id = NEW.predecessor_enrolment_id
))
OR (NEW.previous_enrolment_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM tuition360_enrolments conflict
  WHERE conflict.id <> NEW.id
    AND conflict.previous_enrolment_id = NEW.previous_enrolment_id
))
OR (NEW.source_review_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM tuition360_enrolments conflict
  WHERE conflict.id <> NEW.id
    AND conflict.source_review_id = NEW.source_review_id
))
BEGIN
  SELECT RAISE(ABORT, 'E1 enrolment replacement would bypass immutable relationship invariants or screening provenance');
END;

-- SQLite REPLACE may delete another row for any UNIQUE/PRIMARY KEY conflict
-- before inserting or updating. Preflight each cross-ID partial unique key;
-- same-ID replacement is checked by the relationship replacement guard above.
-- The standalone id and (id, student_id) indexes identify that same logical
-- row; the other entries mirror indexes in migrations 0005, 0009, and 0016.
CREATE TRIGGER tuition360_e1_replace_conflict_insert_guard
BEFORE INSERT ON tuition360_enrolments
WHEN EXISTS (
  SELECT 1
  FROM tuition360_enrolments conflict
  WHERE conflict.id <> NEW.id
    AND (
      (NEW.source_screening_id IS NOT NULL AND conflict.source_screening_id = NEW.source_screening_id)
      OR (NEW.previous_enrolment_id IS NOT NULL AND conflict.previous_enrolment_id = NEW.previous_enrolment_id)
      OR (NEW.source_review_id IS NOT NULL AND conflict.source_review_id = NEW.source_review_id)
      OR (NEW.predecessor_enrolment_id IS NOT NULL AND conflict.predecessor_enrolment_id = NEW.predecessor_enrolment_id)
    )
)
BEGIN
  SELECT RAISE(ABORT, 'E1 enrolment replacement conflict would remove another row');
END;

CREATE TRIGGER tuition360_e1_replace_conflict_update_guard
BEFORE UPDATE OF id, source_screening_id, previous_enrolment_id, source_review_id, predecessor_enrolment_id ON tuition360_enrolments
WHEN EXISTS (
  SELECT 1
  FROM tuition360_enrolments conflict
  WHERE conflict.id <> OLD.id
    AND (
      conflict.id = NEW.id
      OR (NEW.source_screening_id IS NOT NULL AND conflict.source_screening_id = NEW.source_screening_id)
      OR (NEW.previous_enrolment_id IS NOT NULL AND conflict.previous_enrolment_id = NEW.previous_enrolment_id)
      OR (NEW.source_review_id IS NOT NULL AND conflict.source_review_id = NEW.source_review_id)
      OR (NEW.predecessor_enrolment_id IS NOT NULL AND conflict.predecessor_enrolment_id = NEW.predecessor_enrolment_id)
    )
)
BEGIN
  SELECT RAISE(ABORT, 'E1 enrolment replacement conflict would remove another row');
END;

CREATE TRIGGER tuition360_e1_predecessor_student_insert_guard
BEFORE INSERT ON tuition360_enrolments
WHEN EXISTS (
  SELECT 1
  FROM tuition360_enrolments existing
  JOIN tuition360_enrolments successor
    ON successor.predecessor_enrolment_id = existing.id
  WHERE existing.id = NEW.id
    AND existing.student_id IS NOT NEW.student_id
)
BEGIN
  SELECT RAISE(ABORT, 'E1 predecessor student ownership is immutable while referenced');
END;

-- Pre-delivery UPDATE invariants (E1A §§11/20): relationship corrections are
-- allowed before delivery, but the resulting row must be valid and must not
-- introduce a self-reference, cross-student edge, missing predecessor, or
-- cycle. The recursive CTE follows the existing predecessor chain from NEW's
-- predecessor and stops at OLD.id so a cycle of any length is rejected.
CREATE TRIGGER tuition360_e1_relationship_update_guard
BEFORE UPDATE OF student_id, relationship_type, predecessor_enrolment_id, payload ON tuition360_enrolments
WHEN (
    OLD.student_id IS NOT NEW.student_id
    OR OLD.relationship_type IS NOT NEW.relationship_type
    OR OLD.predecessor_enrolment_id IS NOT NEW.predecessor_enrolment_id
    OR json_extract(OLD.payload, '$.studentId') IS NOT json_extract(NEW.payload, '$.studentId')
    OR json_extract(OLD.payload, '$.relationshipType') IS NOT json_extract(NEW.payload, '$.relationshipType')
    OR json_extract(OLD.payload, '$.predecessorEnrolmentId') IS NOT json_extract(NEW.payload, '$.predecessorEnrolmentId')
    OR json_extract(OLD.payload, '$.previousEnrolmentId') IS NOT json_extract(NEW.payload, '$.previousEnrolmentId')
    OR json_extract(OLD.payload, '$.sourceReviewId') IS NOT json_extract(NEW.payload, '$.sourceReviewId')
  )
  AND (
    (NEW.relationship_type = 'independent' AND NEW.predecessor_enrolment_id IS NOT NULL)
    OR (NEW.relationship_type = 'progression' AND NEW.predecessor_enrolment_id IS NULL)
    OR NEW.predecessor_enrolment_id = NEW.id
    OR (NEW.predecessor_enrolment_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM tuition360_enrolments predecessor
      WHERE predecessor.id = NEW.predecessor_enrolment_id
        AND predecessor.student_id = NEW.student_id
    ))
    OR (NEW.previous_enrolment_id IS NOT NULL AND (
      NEW.relationship_type <> 'progression'
      OR NEW.predecessor_enrolment_id IS NOT NEW.previous_enrolment_id
    ))
    OR json_extract(NEW.payload, '$.studentId') IS NOT NEW.student_id
    OR json_extract(NEW.payload, '$.previousEnrolmentId') IS NOT NEW.previous_enrolment_id
    OR json_extract(NEW.payload, '$.sourceReviewId') IS NOT NEW.source_review_id
    OR json_extract(NEW.payload, '$.relationshipType') IS NOT NEW.relationship_type
    OR json_extract(NEW.payload, '$.predecessorEnrolmentId') IS NOT NEW.predecessor_enrolment_id
    OR EXISTS (
      WITH RECURSIVE reachable(id) AS (
        SELECT NEW.predecessor_enrolment_id
        UNION
        SELECT enrolment.predecessor_enrolment_id
        FROM tuition360_enrolments enrolment
        JOIN reachable ON enrolment.id = reachable.id
        WHERE enrolment.id <> OLD.id
          AND enrolment.predecessor_enrolment_id IS NOT NULL
      )
      SELECT 1 FROM reachable WHERE id = OLD.id
    )
  )
BEGIN
  SELECT RAISE(ABORT, 'E1 enrolment relationship invariant violated');
END;

CREATE TRIGGER tuition360_e1_screening_provenance_update_guard
BEFORE UPDATE OF source_screening_id, curriculum_version_id, student_id, payload ON tuition360_enrolments
WHEN OLD.source_screening_id IS NOT NEW.source_screening_id
  OR json_extract(OLD.payload, '$.sourceScreeningId') IS NOT json_extract(NEW.payload, '$.sourceScreeningId')
  OR json_extract(NEW.payload, '$.sourceScreeningId') IS NOT NEW.source_screening_id
  OR (NEW.source_screening_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM tuition360_assessment_sessions screening
    WHERE screening.id = NEW.source_screening_id
      AND screening.student_id = NEW.student_id
      AND screening.kind = 'screening'
      AND screening.status = 'completed'
      AND CASE WHEN json_valid(screening.payload) THEN
        CASE WHEN json_type(screening.payload) = 'object'
          THEN json_type(screening.payload, '$.recommendationCurriculumVersionId') = 'text'
            AND json_extract(screening.payload, '$.recommendationCurriculumVersionId') = NEW.curriculum_version_id
            AND (screening.recommendation_curriculum_version_id IS NULL
              OR screening.recommendation_curriculum_version_id =
                json_extract(screening.payload, '$.recommendationCurriculumVersionId'))
          ELSE 0
        END
      ELSE 0 END
      AND CASE WHEN json_valid(NEW.payload) THEN
        CASE WHEN json_type(NEW.payload) = 'object'
          THEN json_type(NEW.payload, '$.curriculumVersionId') = 'text'
            AND json_extract(NEW.payload, '$.curriculumVersionId') = NEW.curriculum_version_id
          ELSE 0
        END
      ELSE 0 END
  ))
BEGIN
  SELECT RAISE(ABORT, 'E1 screening provenance is immutable and must match its normalized column');
END;

CREATE TRIGGER tuition360_e1_linked_screening_update_guard
BEFORE UPDATE ON tuition360_assessment_sessions
BEGIN
  SELECT CASE WHEN NEW.id IS NOT OLD.id
    AND EXISTS (
      SELECT 1 FROM tuition360_enrolments
      WHERE source_screening_id = NEW.id
    )
  THEN RAISE(ABORT, 'E1 linked screening provenance is immutable') END;

  SELECT CASE WHEN EXISTS (
    SELECT 1
    FROM tuition360_enrolments enrolment
    JOIN tuition360_assessment_sessions existing
      ON existing.id = enrolment.source_screening_id
    WHERE enrolment.source_screening_id = OLD.id
      AND (
        NEW.id IS NOT OLD.id
        OR NEW.school_id IS NOT OLD.school_id
        OR NEW.student_id IS NOT OLD.student_id
        OR NEW.guardian_id IS NOT OLD.guardian_id
        OR NEW.enrolment_id IS NOT OLD.enrolment_id
        OR NEW.definition_id IS NOT OLD.definition_id
        OR NEW.curriculum_version_id IS NOT OLD.curriculum_version_id
        OR NEW.assessment_version_id IS NOT OLD.assessment_version_id
        OR NEW.rubric_version_id IS NOT OLD.rubric_version_id
        OR NEW.lesson_template_id IS NOT OLD.lesson_template_id
        OR NEW.session_id IS NOT OLD.session_id
        OR NEW.report_version_id IS NOT OLD.report_version_id
        OR NEW.entity_type IS NOT OLD.entity_type
        OR NEW.entity_id IS NOT OLD.entity_id
        OR NEW.teacher_id IS NOT OLD.teacher_id
        OR NEW.status IS NOT OLD.status
        OR NEW.kind IS NOT OLD.kind
        OR NEW.version_number IS NOT OLD.version_number
        OR NEW.token_hash IS NOT OLD.token_hash
        OR NEW.expires_at IS NOT OLD.expires_at
        OR (
          NEW.recommendation_curriculum_version_id IS NOT OLD.recommendation_curriculum_version_id
          AND NOT (
            OLD.recommendation_curriculum_version_id IS NULL
            AND NEW.recommendation_curriculum_version_id = json_extract(OLD.payload, '$.recommendationCurriculumVersionId')
          )
        )
        OR CASE WHEN json_valid(NEW.payload) THEN
          CASE WHEN json_type(NEW.payload) = 'object'
            THEN json(NEW.payload) IS NOT json(existing.payload)
            ELSE 1
          END
        ELSE 1 END
        OR NEW.id IS NOT enrolment.source_screening_id
        OR NEW.student_id IS NOT enrolment.student_id
        OR NEW.kind IS NOT 'screening'
        OR NEW.status IS NOT 'completed'
        OR CASE WHEN json_valid(NEW.payload) THEN
          CASE WHEN json_type(NEW.payload) = 'object'
            THEN json_type(NEW.payload, '$.recommendationCurriculumVersionId') IS NOT 'text'
              OR json_extract(NEW.payload, '$.recommendationCurriculumVersionId') IS NOT enrolment.curriculum_version_id
              OR (NEW.recommendation_curriculum_version_id IS NOT NULL
                AND NEW.recommendation_curriculum_version_id IS NOT
                  json_extract(NEW.payload, '$.recommendationCurriculumVersionId'))
            ELSE 1
          END
        ELSE 1 END
      )
  )
  THEN RAISE(ABORT, 'E1 linked screening provenance is immutable') END;
END;

CREATE TRIGGER tuition360_e1_linked_screening_replace_guard
BEFORE INSERT ON tuition360_assessment_sessions
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1
    FROM tuition360_enrolments enrolment
    JOIN tuition360_assessment_sessions existing
      ON existing.id = enrolment.source_screening_id
    WHERE enrolment.source_screening_id = NEW.id
      AND (
        NEW.school_id IS NOT existing.school_id
        OR NEW.student_id IS NOT existing.student_id
        OR NEW.guardian_id IS NOT existing.guardian_id
        OR NEW.enrolment_id IS NOT existing.enrolment_id
        OR NEW.definition_id IS NOT existing.definition_id
        OR NEW.curriculum_version_id IS NOT existing.curriculum_version_id
        OR NEW.assessment_version_id IS NOT existing.assessment_version_id
        OR NEW.rubric_version_id IS NOT existing.rubric_version_id
        OR NEW.lesson_template_id IS NOT existing.lesson_template_id
        OR NEW.session_id IS NOT existing.session_id
        OR NEW.report_version_id IS NOT existing.report_version_id
        OR NEW.entity_type IS NOT existing.entity_type
        OR NEW.entity_id IS NOT existing.entity_id
        OR NEW.teacher_id IS NOT existing.teacher_id
        OR NEW.status IS NOT existing.status
        OR NEW.kind IS NOT existing.kind
        OR NEW.version_number IS NOT existing.version_number
        OR NEW.token_hash IS NOT existing.token_hash
        OR NEW.expires_at IS NOT existing.expires_at
        OR (
          NEW.recommendation_curriculum_version_id IS NOT existing.recommendation_curriculum_version_id
          AND NOT (
            existing.recommendation_curriculum_version_id IS NULL
            AND NEW.recommendation_curriculum_version_id = json_extract(existing.payload, '$.recommendationCurriculumVersionId')
          )
        )
        OR CASE WHEN json_valid(NEW.payload) THEN
          CASE WHEN json_type(NEW.payload) = 'object'
            THEN json(NEW.payload) IS NOT json(existing.payload)
            ELSE 1
          END
        ELSE 1 END
        OR NEW.student_id IS NOT enrolment.student_id
        OR NEW.kind IS NOT 'screening'
        OR NEW.status IS NOT 'completed'
        OR CASE WHEN json_valid(NEW.payload) THEN
          CASE WHEN json_type(NEW.payload) = 'object'
            THEN json_type(NEW.payload, '$.recommendationCurriculumVersionId') IS NOT 'text'
              OR json_extract(NEW.payload, '$.recommendationCurriculumVersionId') IS NOT enrolment.curriculum_version_id
              OR (NEW.recommendation_curriculum_version_id IS NOT NULL
                AND NEW.recommendation_curriculum_version_id IS NOT
                  json_extract(NEW.payload, '$.recommendationCurriculumVersionId'))
            ELSE 1
          END
        ELSE 1 END
      )
  )
  THEN RAISE(ABORT, 'E1 linked screening provenance is immutable') END;
END;

-- A predecessor's student ownership cannot change while a progression
-- successor points at it. This protects the reverse side of the same-student
-- invariant; the update guard above protects a successor changing its own
-- student_id.
CREATE TRIGGER tuition360_e1_predecessor_student_update_guard
BEFORE UPDATE OF student_id ON tuition360_enrolments
WHEN OLD.student_id IS NOT NEW.student_id
  AND EXISTS (
    SELECT 1
    FROM tuition360_enrolments successor
    WHERE successor.predecessor_enrolment_id = OLD.id
  )
BEGIN
  SELECT RAISE(ABORT, 'E1 predecessor student ownership is immutable while referenced');
END;

-- Mutability (E1A §20): a durable timestamp records the first delivery start,
-- including legacy rows, so deleting lesson rows or later cancelling delivery
-- cannot reopen relationship correction.
CREATE TRIGGER tuition360_e1_relationship_immutable_update_guard
BEFORE UPDATE OF student_id, relationship_type, predecessor_enrolment_id, payload ON tuition360_enrolments
WHEN (
    OLD.delivery_started_at IS NOT NULL
    OR NEW.delivery_started_at IS NOT NULL
    OR OLD.status IN ('in_progress', 'completed')
    OR NEW.status IN ('in_progress', 'completed')
    OR EXISTS (SELECT 1 FROM tuition360_lesson_sessions ls WHERE ls.enrolment_id = OLD.id)
  )
  AND (
    OLD.student_id IS NOT NEW.student_id
    OR
    OLD.relationship_type IS NOT NEW.relationship_type
    OR OLD.predecessor_enrolment_id IS NOT NEW.predecessor_enrolment_id
    OR json_extract(OLD.payload, '$.relationshipType') IS NOT json_extract(NEW.payload, '$.relationshipType')
    OR json_extract(OLD.payload, '$.predecessorEnrolmentId') IS NOT json_extract(NEW.payload, '$.predecessorEnrolmentId')
    OR json_extract(OLD.payload, '$.previousEnrolmentId') IS NOT json_extract(NEW.payload, '$.previousEnrolmentId')
    OR json_extract(OLD.payload, '$.sourceReviewId') IS NOT json_extract(NEW.payload, '$.sourceReviewId')
  )
BEGIN
  SELECT RAISE(ABORT, 'E1 relationship metadata is immutable once delivery has begun');
END;

CREATE TRIGGER tuition360_e1_delivery_started_insert_marker
AFTER INSERT ON tuition360_enrolments
WHEN NEW.delivery_started_at IS NULL
  AND (NEW.status IN ('in_progress', 'completed') OR EXISTS (
    SELECT 1 FROM tuition360_lesson_sessions session WHERE session.enrolment_id = NEW.id
  ))
BEGIN
  UPDATE tuition360_enrolments
    SET delivery_started_at = COALESCE(NEW.updated_at, CURRENT_TIMESTAMP)
    WHERE id = NEW.id AND delivery_started_at IS NULL;
END;

CREATE TRIGGER tuition360_e1_delivery_started_update_marker
AFTER UPDATE OF status ON tuition360_enrolments
WHEN NEW.delivery_started_at IS NULL
  AND (NEW.status IN ('in_progress', 'completed') OR EXISTS (
    SELECT 1 FROM tuition360_lesson_sessions session WHERE session.enrolment_id = NEW.id
  ))
BEGIN
  UPDATE tuition360_enrolments
    SET delivery_started_at = COALESCE(NEW.updated_at, CURRENT_TIMESTAMP)
    WHERE id = NEW.id AND delivery_started_at IS NULL;
END;

CREATE TRIGGER tuition360_e1_delivery_started_session_marker
AFTER INSERT ON tuition360_lesson_sessions
WHEN EXISTS (
  SELECT 1 FROM tuition360_enrolments enrolment
  WHERE enrolment.id = NEW.enrolment_id AND enrolment.delivery_started_at IS NULL
)
BEGIN
  UPDATE tuition360_enrolments
    SET delivery_started_at = COALESCE(updated_at, CURRENT_TIMESTAMP)
    WHERE id = NEW.enrolment_id AND delivery_started_at IS NULL;
END;

CREATE TRIGGER tuition360_e1_delivery_started_marker_guard
BEFORE UPDATE OF delivery_started_at ON tuition360_enrolments
WHEN OLD.delivery_started_at IS NOT NULL
  AND NEW.delivery_started_at IS NOT OLD.delivery_started_at
BEGIN
  SELECT RAISE(ABORT, 'E1 delivery-start evidence is immutable');
END;

SELECT * FROM pragma_foreign_key_check;
