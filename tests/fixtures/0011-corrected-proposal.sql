-- NON-AUTHORITATIVE PATCH PROPOSAL — M1 Option A (migration 0011 forensics).
--
-- This is NOT migrations/0011_student_guardian_field_limits.sql and does not
-- replace it. It is a fixture consumed only by
-- tests/h2-migration-upgrade-0011-corrected-proposal.test.mjs, which proves
-- this text is a viable drop-in replacement body for the authoritative file
-- IF AND WHEN that replacement is approved (see the M1 decision matrix in
-- docs/M1_MIGRATION_0011_FORENSICS.md — editing the historical migration is
-- gated on confirming M5's applied-migration state, which this session
-- cannot observe).
--
-- Diff from the authoritative 0011, and why it's the whole fix:
--
-- The authoritative file opens with:
--   PRAGMA foreign_keys = ON;
--   PRAGMA defer_foreign_keys = ON;
-- This proposal instead opens with:
--   PRAGMA foreign_keys = OFF;
-- and every other line — the field-length poison-pill guard, both
-- CREATE TABLE ..._v2 / INSERT / DROP / RENAME / CREATE INDEX rebuild
-- blocks for tuition360_students and tuition360_guardians, the
-- pragma_foreign_key_check poison-pill guard, and the trailing
-- `PRAGMA foreign_keys = ON; SELECT * FROM pragma_foreign_key_check;`
-- verification pair — is byte-for-byte identical.
--
-- Root cause this addresses (see tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs
-- and docs/M1_MIGRATION_0011_FORENSICS.md for the full writeup): with
-- `PRAGMA foreign_keys = ON` and `PRAGMA defer_foreign_keys = ON` active,
-- `DROP TABLE tuition360_students` leaves every OTHER live row that holds a
-- foreign key into it permanently bound to the now-dropped table object —
-- SQLite resolves a child row's FK target once, at the time that row's
-- constraint was last established, not dynamically by name — so a same-name
-- table reappearing later (via RENAME) does NOT re-bind those rows to it.
-- The deferred-constraint-violation counter that DROP TABLE increments for
-- each such row is therefore never reconciled within the transaction, and
-- COMMIT refuses with "FOREIGN KEY constraint failed" even though
-- `PRAGMA foreign_key_check` reports zero violations both immediately before
-- the rebuild and immediately after the rejected COMMIT.
--
-- Confirmed experimentally (not merely inferred from docs):
--  - Renaming the referenced table WITHOUT ever dropping the renamed copy
--    commits cleanly, whatever else happens around it.
--  - `PRAGMA legacy_alter_table = ON` (used by 0005 for exactly this reason)
--    does NOT fix this on its own: it stops OTHER tables' FOREIGN KEY clause
--    TEXT from being rewritten on rename, but it does not change which table
--    OBJECT an already-existing child row's constraint is bound to. 0005
--    only avoids this bug because it rebuilds EVERY table in the schema
--    together, in dependency order, so every child row is re-inserted into a
--    freshly created table that is (at the moment of its own creation) bound
--    to the NEW parent, before any _legacy copy is dropped. migrations/0011
--    deliberately rebuilds only tuition360_students/tuition360_guardians and
--    leaves every other table (enrolments, sessions, reports, ...) completely
--    untouched — so their rows stay bound to the OLD students/guardians
--    table object for the rest of the transaction, and dropping that object
--    (by any name) always trips the counter for them.
--  - Disabling FK enforcement (`PRAGMA foreign_keys = OFF`) around the
--    DROP/CREATE/RENAME sequence avoids the bookkeeping entirely, matching
--    SQLite's own documented procedure for "Making Other Kinds Of Table
--    Schema Changes" (https://www.sqlite.org/lang_altertable.html, step 1:
--    "If foreign key constraints are enabled, disable them using
--    PRAGMA foreign_keys=OFF").
--
-- CRITICAL CAVEAT — this is why this proposal is NOT a same-text drop-in for
-- migrations/0011 as currently invoked by every existing test harness in
-- this repo: `PRAGMA foreign_keys` is a documented no-op while a transaction
-- is already open (SQLite can only enable/disable FK enforcement when there
-- is no pending BEGIN). Every migration-application path this repo currently
-- tests (tests/h2-migration-shared.mjs applyMigration, and everything it is
-- used by) wraps each migration FILE in an external BEGIN...COMMIT, so a
-- `PRAGMA foreign_keys = OFF` placed where the authoritative 0011 currently
-- opens is silently ignored. This proposal is therefore self-transactional —
-- it opens its OWN BEGIN/COMMIT around the FK-sensitive section, and must be
-- applied to a connection that has NOT already opened an outer transaction
-- (i.e. in default autocommit mode), never inside a caller-managed
-- BEGIN/COMMIT. tests/h2-migration-upgrade-0011-corrected-proposal.test.mjs
-- applies it exactly that way (see applyCorrectedProposal there) and
-- confirms the fix holds under that model. Whether the real production
-- migration runner (Cloudflare D1's `wrangler d1 migrations apply`, which
-- this infrastructure-independent session cannot invoke or inspect) applies
-- each file inside its own pre-opened transaction or in autocommit mode is
-- NOT verified here — see the M1 decision matrix
-- (docs/M1_MIGRATION_0011_FORENSICS.md) for why that is exactly the kind of
-- fact that must be confirmed against real infrastructure before this
-- proposal is adopted as migrations/0011's replacement body.
--
-- Safety is not weakened by turning enforcement off during the rebuild: the
-- poison-pill guard already present at the end of the authoritative file
-- (`INSERT ... WHERE EXISTS (SELECT 1 FROM pragma_foreign_key_check)`) does
-- a real, non-deferred, full-database foreign-key scan and aborts the
-- transaction loudly (NOT NULL violation on tuition360_schools.id) if it
-- finds ANY violation, consistent or not, deferred-counter or not. That
-- check runs unchanged in this proposal, so a migration that actually
-- corrupts a foreign key still fails loudly at COMMIT — only the spurious
-- failure on already-consistent data is removed.

PRAGMA foreign_keys = OFF;
BEGIN;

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

COMMIT;
PRAGMA foreign_keys = ON;
SELECT * FROM pragma_foreign_key_check;
