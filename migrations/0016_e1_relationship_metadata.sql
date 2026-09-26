-- E1 (flexible enrolment relationships) — additive pre-publication migration.
-- Additive-only: two new columns plus constraints/indexes referencing only
-- those two new columns. Deliberately does NOT touch, rebuild, or recreate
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

ALTER TABLE tuition360_enrolments
  ADD COLUMN relationship_type TEXT NOT NULL DEFAULT 'independent'
    CHECK (relationship_type IN ('independent', 'progression'));
ALTER TABLE tuition360_enrolments
  ADD COLUMN predecessor_enrolment_id TEXT REFERENCES tuition360_enrolments(id);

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
  OR (NEW.previous_enrolment_id IS NOT NULL AND (
    NEW.relationship_type <> 'progression'
    OR NEW.predecessor_enrolment_id IS NOT NEW.previous_enrolment_id
  ))
  OR json_extract(NEW.payload, '$.studentId') IS NOT NEW.student_id
  OR json_extract(NEW.payload, '$.previousEnrolmentId') IS NOT NEW.previous_enrolment_id
  OR json_extract(NEW.payload, '$.sourceReviewId') IS NOT NEW.source_review_id
  OR json_extract(NEW.payload, '$.relationshipType') IS NOT NEW.relationship_type
  OR json_extract(NEW.payload, '$.predecessorEnrolmentId') IS NOT NEW.predecessor_enrolment_id
BEGIN
  SELECT RAISE(ABORT, 'E1 enrolment relationship invariant violated');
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

-- Mutability (E1A §20): relationship metadata is correctable up until the
-- first LessonSession is materialized for this enrolment (startEnrolment is
-- the sole write path that creates LessonSession rows, E1A §14), and
-- effectively immutable after — including equivalent relationship fields in
-- the repository payload.
CREATE TRIGGER tuition360_e1_relationship_immutable_update_guard
BEFORE UPDATE OF relationship_type, predecessor_enrolment_id, payload ON tuition360_enrolments
WHEN EXISTS (SELECT 1 FROM tuition360_lesson_sessions ls WHERE ls.enrolment_id = OLD.id)
  AND (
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

SELECT * FROM pragma_foreign_key_check;
