// GENUINE MIGRATION BUG — reported here, not fixed (per H2 task constraints:
// migrations/0011_student_guardian_field_limits.sql is a live, already-applied
// migration and its logic is not modified by this task).
//
// Summary: migrations/0011_student_guardian_field_limits.sql rebuilds
// tuition360_students and tuition360_guardians via a "drop-then-rename-in"
// pattern (CREATE ..._v2, INSERT ... SELECT * FROM original, DROP original,
// RENAME ..._v2 TO original) instead of the rename-to-legacy-then-drop
// pattern every other rebuilding migration in this repo uses (0005, 0006,
// 0008, 0012). The migration's own comment explains this choice correctly:
// renaming the *referenced* table would (in modern SQLite, confirmed below)
// cause every other table's FOREIGN KEY clause to be silently rewritten to
// point at the "_legacy" name, which would then be dropped — permanently
// breaking those FKs. Avoiding rename-of-the-referenced-table does fix that
// specific problem.
//
// However, it introduces a *different*, unrelated SQLite behavior: with
// `PRAGMA foreign_keys = ON` and `PRAGMA defer_foreign_keys = ON` (exactly
// what 0011 sets), issuing `DROP TABLE` on a table that other, live rows
// currently reference via a FOREIGN KEY unconditionally increments SQLite's
// per-transaction deferred-constraint-violation counter for every such
// referencing row — and that counter is NOT reconciled when a table of the
// same name and same row ids reappears later in the same transaction via
// `ALTER TABLE ... RENAME TO <original name>`. The result: `COMMIT` fails
// with "FOREIGN KEY constraint failed", even though the data is, in fact,
// fully consistent — `PRAGMA foreign_key_check` reports zero violations both
// immediately before 0011 runs and immediately after the rejected COMMIT.
//
// Practical impact: 0011 will fail this way on ANY database where
// tuition360_students or tuition360_guardians already has rows that other
// tables (enrolments, assessment_sessions, report_versions,
// parent_report_access, parent_decisions, screening_results, lesson_sessions,
// reviews, take_home_assignments, student_guardians, ...) hold live
// non-NULL foreign keys into — i.e. essentially any real, populated
// database being upgraded in place. It does NOT reproduce in this repo's
// existing test suite because every existing test that runs 0011 applies
// ALL migrations to an EMPTY database first and only seeds data afterwards
// through the application/repository layer (see e.g.
// tests/staff-identity.test.mjs, tests/t11-golden-journey.test.mjs,
// tests/dashboard-activity-bounded.test.mjs) — so 0011 has apparently never
// been exercised, in this repo's own test suite, against a database that
// already contains historical data at the point 0011 runs. H2's job is
// exactly upgrading a database that already has historical data, which is
// how this was found.
import assert from "node:assert/strict";
import test from "node:test";
import { applyMigration, applyMigrations, newDatabase, add, payload, foreignKeyCheck } from "./h2-migration-shared.mjs";

test("BUG: a same-connection DROP TABLE + RENAME-in rebuild trips SQLite's deferred FK counter even for fully consistent data (minimal 2-table repro, independent of this repo's schema)", () => {
  const database = newDatabase();
  database.exec(`
    CREATE TABLE parent(id TEXT PRIMARY KEY);
    CREATE TABLE child(id TEXT PRIMARY KEY, parent_id TEXT REFERENCES parent(id));
    INSERT INTO parent VALUES('p1');
    INSERT INTO child VALUES('c1', 'p1');
  `);
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("PRAGMA defer_foreign_keys = ON");
  database.exec("BEGIN");
  database.exec(`
    CREATE TABLE parent_v2(id TEXT PRIMARY KEY);
    INSERT INTO parent_v2 SELECT * FROM parent;
    DROP TABLE parent;
    ALTER TABLE parent_v2 RENAME TO parent;
  `);
  // The rebuilt table is byte-for-byte equivalent and self-consistent...
  assert.deepEqual(database.prepare("SELECT * FROM parent").all().map((row) => row.id), ["p1"]);
  assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  // ...yet COMMIT still fails.
  assert.throws(() => database.exec("COMMIT"), /FOREIGN KEY constraint failed/);
  database.exec("ROLLBACK");
});

test("BUG: migrations/0011_student_guardian_field_limits.sql fails at COMMIT for a database with pre-existing, fully consistent referencing data", async () => {
  const database = newDatabase();
  await applyMigrations(database, [
    "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
    "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
    "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
    "0010_staff_identity_link.sql",
  ]);

  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-bug", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-bug", "SCH-bug", "active", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-bug", "SCH-bug", "STF-bug", "active", payload({ name: "A", schoolLevel: "P3", notes: "" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-bug", "SCH-bug", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-bug", "CD-bug", "published", 1, payload({}), "2024-01-01T00:00:00.000Z"]);
  // A single, ordinary, fully-valid enrolment row is enough: it holds a live
  // FOREIGN KEY (student_id) into tuition360_students.
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-bug", "STU-bug", "CV-bug", "STF-bug", "in_progress", payload({}), "2024-01-01T00:00:00.000Z"]);

  assert.deepEqual(foreignKeyCheck(database), [], "data is fully consistent before 0011 runs");

  await assert.rejects(
    applyMigration(database, "0011_student_guardian_field_limits.sql"),
    /FOREIGN KEY constraint failed/,
    "0011 should not fail for consistent data, but currently does — see the header comment on this file",
  );

  // Confirm the migration wrapper's rollback left no partial/corrupt state,
  // and that the "violation" was indeed spurious: the exact same data is
  // still fully consistent by PRAGMA foreign_key_check immediately after.
  assert.deepEqual(foreignKeyCheck(database), []);
  assert.equal(database.prepare("SELECT count(*) AS c FROM tuition360_students").get().c, 1);
  assert.equal(database.prepare("SELECT count(*) AS c FROM tuition360_enrolments").get().c, 1);
});

test("0011 succeeds when applied to an EMPTY database (matches how the rest of this repo's test suite exercises it)", async () => {
  const database = newDatabase();
  await applyMigrations(database, [
    "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
    "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
    "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
    "0010_staff_identity_link.sql",
  ]);
  await applyMigration(database, "0011_student_guardian_field_limits.sql");
  assert.deepEqual(foreignKeyCheck(database), []);
});
