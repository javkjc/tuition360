-- E1 (flexible enrolment relationships) — PROVISIONAL, next-version-local only.
-- Additive-only: two new columns plus constraints/indexes referencing only
-- those two new columns. Deliberately does NOT touch, rebuild, or recreate
-- tuition360_enrolments' existing structure — the opposite shape from
-- migration 0011's rebuild-with-live-FK-references failure pattern
-- (docs/M1_MIGRATION_0011_FORENSICS.md §1.2). Guards use triggers, not
-- ALTER-added multi-column CHECK constraints, mirroring 0009's established
-- pattern (SQLite ALTER TABLE ADD COLUMN cannot add a CHECK referencing
-- other columns; this repo already solves that with triggers, not rebuilds).
--
-- This migration's filename/position in the sequence is PROVISIONAL until
-- migration 0011's hosted/deployment reconciliation is authoritatively
-- resolved (see docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §23 and
-- docs/project/PROJECT_FREEZE_AND_RESUME.md §14). It has never been applied
-- to any hosted/remote D1 database and must not be until that reconciliation
-- completes and this migration's SQL is itself revalidated against the
-- authoritative predecessor schema at that time.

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
  SET payload = json_set(payload, '$.relationshipType', 'independent')
  WHERE previous_enrolment_id IS NULL;

CREATE UNIQUE INDEX tuition360_enrolments_predecessor_enrolment_uq
  ON tuition360_enrolments(predecessor_enrolment_id)
  WHERE predecessor_enrolment_id IS NOT NULL;
CREATE INDEX tuition360_enrolments_predecessor_enrolment_idx
  ON tuition360_enrolments(predecessor_enrolment_id);

-- Insert-time invariants (E1A §11): relationship_type/predecessor_enrolment_id
-- must be paired consistently; self-reference is impossible; a predecessor
-- must already exist (making cycles impossible by construction, no runtime
-- graph walk needed); a predecessor may only ever belong to the same
-- student (cross-student progression is impossible).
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
BEGIN
  SELECT RAISE(ABORT, 'E1 enrolment relationship invariant violated');
END;

-- Mutability (E1A §20): relationship metadata is correctable up until the
-- first LessonSession is materialized for this enrolment (startEnrolment is
-- the sole write path that creates LessonSession rows, E1A §14), and
-- effectively immutable after — matching this codebase's existing pattern
-- for every other provenance field.
CREATE TRIGGER tuition360_e1_relationship_update_guard
BEFORE UPDATE OF relationship_type, predecessor_enrolment_id ON tuition360_enrolments
WHEN (OLD.relationship_type IS NOT NEW.relationship_type OR OLD.predecessor_enrolment_id IS NOT NEW.predecessor_enrolment_id)
  AND EXISTS (SELECT 1 FROM tuition360_lesson_sessions ls WHERE ls.enrolment_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'E1 relationship metadata is immutable once delivery has begun');
END;

SELECT * FROM pragma_foreign_key_check;
