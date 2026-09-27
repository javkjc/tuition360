// H2 migration upgrade fixture A: "early normalized schema" milestone.
//
// Boundary: right after 0002_tuition360_normalized.sql (2 migrations applied),
// before 0003_student_guardian_metadata.sql. See tests/h2-migration-shared.mjs
// MILESTONES.A_early_normalized for the justification (0002 is the migration
// that actually establishes the normalized table set; 0003 only adds two
// metadata columns to an already-existing junction table).
//
// This is the deepest upgrade path exercised in the H2 suite: it seeds data
// under the very first normalized schema (no FK/CHECK enforcement on most
// tables yet) and carries it through 0003..0010, including the two
// corrective rebuilds (0005, 0006). That upgrade path preserves history and
// passes integrity checks cleanly. Continuing into 0011 (the drop-then-rename
// students/guardians rebuild) then hits a genuine, previously-undetected
// migration bug — see the second test below and
// tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs for the full
// standalone reproduction.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  MILESTONES, applyMigrationRange, newDatabase, seedMilestoneA,
  rowCount, integrityCheck, foreignKeyCheck,
} from "./h2-migration-shared.mjs";

const HISTORICAL_TABLES = [
  "tuition360_schools", "tuition360_staff_users", "tuition360_students", "tuition360_guardians",
  "tuition360_curriculum_definitions", "tuition360_curriculum_versions",
  "tuition360_assessment_sessions", "tuition360_screening_results", "tuition360_enrolments",
  "tuition360_report_versions", "tuition360_parent_report_access", "tuition360_parent_decisions",
  "tuition360_activity_records",
];

test("H2-A: fixture seeds cleanly under the early normalized (post-0002) schema", async () => {
  const database = newDatabase();
  await seedMilestoneA(database);
  assert.equal(rowCount(database, "tuition360_students"), 1);
  assert.equal(rowCount(database, "tuition360_enrolments"), 1);
});

test("H2-A: upgrading from the early normalized schema through 0010 preserves history and passes integrity checks", async () => {
  const database = newDatabase();
  await seedMilestoneA(database);
  const before = new Map(HISTORICAL_TABLES.map((table) => [table, rowCount(database, table)]));

  // Only as far as 0010 (index 10, i.e. up to and including 0010) — see the
  // "H2-A hits the 0011 rebuild bug" test below for why the upgrade cannot
  // continue past 0011 for a database that (like this one) already has real
  // rows referencing tuition360_students/tuition360_guardians.
  await applyMigrationRange(database, MILESTONES.A_early_normalized, 10);

  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count preserved across 0003..0010`);
  }

  assert.deepEqual(integrityCheck(database), ["ok"]);
  assert.deepEqual(foreignKeyCheck(database), []);

  // 0005: legacy student_id link on guardians moved into the junction table, column nulled.
  assert.equal(database.prepare("SELECT student_id FROM tuition360_guardians WHERE id = 'GRD-h2a-1'").get().student_id, null);
  assert.ok(database.prepare("SELECT 1 FROM tuition360_student_guardians WHERE student_id = 'STU-h2a-1' AND guardian_id = 'GRD-h2a-1'").get());

  // Enrolment predates the source_screening_id column (added in 0004): the
  // corrective 0005 migration only backfills relational data it can actually
  // derive, so the column legitimately stays NULL while the historical
  // recommendation survives untouched in the JSON payload.
  const enrolment = database.prepare("SELECT source_screening_id, payload FROM tuition360_enrolments WHERE id = 'ENR-h2a-1'").get();
  assert.equal(enrolment.source_screening_id, null);
  assert.equal(JSON.parse(enrolment.payload).sourceScreeningId, "SES-h2a-screen");

  // Report provenance/type from the earliest schema survives untouched (it was never a curriculum_completion report).
  const report = database.prepare("SELECT payload FROM tuition360_report_versions WHERE id = 'RPV-h2a-1'").get();
  assert.equal(JSON.parse(report.payload).type, "screening_evaluation");
});

test("H2-A: continuing the upgrade into 0011 hits the drop-then-rename FK-rebuild bug (see h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs)", async () => {
  const database = newDatabase();
  await seedMilestoneA(database);
  await applyMigrationRange(database, MILESTONES.A_early_normalized, 10);
  const before = new Map(HISTORICAL_TABLES.map((table) => [table, rowCount(database, table)]));

  // GENUINE BUG (reported, not fixed — see the dedicated regression test and
  // the final H2 report for full detail): 0011 rebuilds tuition360_students
  // and tuition360_guardians via DROP TABLE + CREATE v2 + RENAME v2 into
  // place. When other tables (here: enrolments, assessment_sessions,
  // report_versions, parent_report_access, parent_decisions,
  // screening_results, student_guardians) already hold live rows whose
  // FOREIGN KEY value references an existing tuition360_students/guardians
  // row, SQLite's deferred foreign-key violation counter (PRAGMA
  // defer_foreign_keys=ON) is incremented by the DROP TABLE of the
  // referenced table and is NOT reconciled when a table of the same name
  // and same row ids reappears via the later RENAME — so COMMIT fails with
  // "FOREIGN KEY constraint failed" even though the data is fully
  // consistent (PRAGMA foreign_key_check reports zero violations both
  // before applying 0011 and immediately after this rejected COMMIT).
  await assert.rejects(
    applyMigrationRange(database, 10, 11),
    /FOREIGN KEY constraint failed/,
  );

  // The migration wrapper's BEGIN/COMMIT-or-ROLLBACK means the failed
  // attempt leaves no partial/corrupt state: schema and data are exactly as
  // they were before the attempt (fails loudly, not silently).
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_students'").get());
  assert.equal(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_students_v2'").get(), undefined);
  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count unchanged after the rejected 0011 attempt`);
  }
  assert.deepEqual(integrityCheck(database), ["ok"]);
  assert.deepEqual(foreignKeyCheck(database), []);
});

test("H2-A: M1 Option A corrected-0011 proposal unblocks this exact richest historical fixture through to HEAD (0015), preserving every row", async () => {
  const database = newDatabase();
  await seedMilestoneA(database);
  await applyMigrationRange(database, MILESTONES.A_early_normalized, 10);
  const before = new Map(HISTORICAL_TABLES.map((table) => [table, rowCount(database, table)]));

  // Apply the non-authoritative M1 Option A proposal (see
  // tests/fixtures/0011-corrected-proposal.sql and
  // tests/h2-migration-upgrade-0011-corrected-proposal.test.mjs) in place of
  // the authoritative migrations/0011 for this exact fixture, which is the
  // richest populated pre-0011 database this suite exercises (screening
  // results, enrolment, report, parent access/decision, activity record —
  // six different tables all holding live foreign keys into
  // tuition360_students, plus guardians linked via the junction table).
  const proposalSql = await readFile(new URL("./fixtures/0011-corrected-proposal.sql", import.meta.url), "utf8");
  database.exec(proposalSql);

  await applyMigrationRange(database, 11, 15);

  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count preserved across corrected-0011 + 0012..0015`);
  }
  assert.deepEqual(integrityCheck(database), ["ok"]);
  assert.deepEqual(foreignKeyCheck(database), []);

  // Spot-check that references survived pointing at the SAME ids, not just
  // the same counts (rules out an accidental id-remap silently "fixing" the count).
  const enrolment = database.prepare("SELECT student_id, curriculum_version_id FROM tuition360_enrolments WHERE id = 'ENR-h2a-1'").get();
  assert.equal(enrolment.student_id, "STU-h2a-1");
  assert.equal(enrolment.curriculum_version_id, "CV-h2a");
  const access = database.prepare("SELECT student_id, guardian_id, report_version_id FROM tuition360_parent_report_access WHERE id = 'SHR-h2a-1'").get();
  assert.equal(access.student_id, "STU-h2a-1");
  assert.equal(access.guardian_id, "GRD-h2a-1");
  assert.equal(access.report_version_id, "RPV-h2a-1");
  assert.equal(database.prepare("SELECT length(json_extract(payload, '$.name')) AS n FROM tuition360_students WHERE id = 'STU-h2a-1'").get().n <= 160, true);
});
