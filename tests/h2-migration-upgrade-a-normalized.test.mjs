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
  MILESTONES, applyMigrationRange, newDatabase, add, payload,
  rowCount, integrityCheck, foreignKeyCheck,
} from "./h2-migration-shared.mjs";

async function seedMilestoneA(database) {
  await applyMigrationRange(database, 0, MILESTONES.A_early_normalized);

  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-h2a", payload({ id: "SCH-h2a", name: "Harborview Centre" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-h2a-1", "SCH-h2a", "active", payload({ id: "STF-h2a-1", name: "T. Lim" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-h2a-1", "SCH-h2a", "STF-h2a-1", "active", payload({ id: "STU-h2a-1", name: "A. Tan", schoolLevel: "Primary 3", notes: "Historical record from the early normalized schema." }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_guardians", ["id", "status", "payload", "updated_at"], ["GRD-h2a-1", "active", payload({ id: "GRD-h2a-1", name: "B. Tan", relationship: "Mother", email: "b.tan@example.invalid", phone: "+65 9000 0001" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_student_guardians", ["student_id", "guardian_id"], ["STU-h2a-1", "GRD-h2a-1"]);

  add(database, "tuition360_assessment_definitions", ["id", "school_id", "payload", "updated_at"], ["AD-h2a", "SCH-h2a", payload({ id: "AD-h2a" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_assessment_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["AV-h2a", "AD-h2a", "published", 1, payload({ id: "AV-h2a" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_definitions", ["id", "school_id", "payload", "updated_at"], ["RD-h2a", "SCH-h2a", payload({ id: "RD-h2a" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["RV-h2a", "RD-h2a", "published", 1, payload({ id: "RV-h2a" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2a", "SCH-h2a", payload({ id: "CD-h2a", title: "Foundational Communication" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2a", "CD-h2a", "published", 1, payload({ id: "CV-h2a" }), "2024-01-01T00:00:00.000Z"]);

  // 0002 predates the dedicated recommendation_curriculum_version_id column
  // (added in 0004); the historical recommendation lived only in payload JSON.
  add(database, "tuition360_assessment_sessions", ["id", "student_id", "assessment_version_id", "rubric_version_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["SES-h2a-screen", "STU-h2a-1", "AV-h2a", "RV-h2a", "STF-h2a-1", "completed", "screening", payload({ id: "SES-h2a-screen", completedAt: "2024-01-05T00:00:00.000Z", recommendedCurriculumVersionId: "CV-h2a" }), "2024-01-05T00:00:00.000Z"]);
  add(database, "tuition360_screening_results", ["id", "screening_session_id", "student_id", "criterion_id", "label", "weight", "score", "payload", "updated_at"], ["SCR-h2a-1", "SES-h2a-screen", "STU-h2a-1", "communication", "Communication", 0.5, 80, payload({}), "2024-01-05T00:00:00.000Z"]);
  add(database, "tuition360_screening_results", ["id", "screening_session_id", "student_id", "criterion_id", "label", "weight", "score", "payload", "updated_at"], ["SCR-h2a-2", "SES-h2a-screen", "STU-h2a-1", "motor", "Motor skills", 0.5, 70, payload({}), "2024-01-05T00:00:00.000Z"]);

  // source_screening_id (0004) and recommendation_curriculum_version_id (0004
  // on report_versions) don't exist yet either at this milestone.
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-h2a-1", "STU-h2a-1", "CV-h2a", "STF-h2a-1", "in_progress", payload({ id: "ENR-h2a-1", sourceScreeningId: "SES-h2a-screen" }), "2024-01-06T00:00:00.000Z"]);

  add(database, "tuition360_report_versions", ["id", "student_id", "enrolment_id", "curriculum_version_id", "status", "version_number", "payload", "updated_at"], ["RPV-h2a-1", "STU-h2a-1", "ENR-h2a-1", "CV-h2a", "current", 1, payload({ id: "RPV-h2a-1", type: "screening_evaluation", publishedAt: "2024-01-05T00:00:00.000Z", recommendationCurriculumVersionId: "CV-h2a" }), "2024-01-05T00:00:00.000Z"]);

  add(database, "tuition360_parent_report_access", ["id", "student_id", "guardian_id", "report_version_id", "status", "token_hash", "payload", "updated_at"], ["SHR-h2a-1", "STU-h2a-1", "GRD-h2a-1", "RPV-h2a-1", "sent", "hash-h2a-1", payload({ id: "SHR-h2a-1" }), "2024-01-05T00:00:00.000Z"]);
  add(database, "tuition360_parent_decisions", ["id", "student_id", "guardian_id", "report_version_id", "status", "payload", "updated_at"], ["PDX-h2a-1", "STU-h2a-1", "GRD-h2a-1", "RPV-h2a-1", "accepted", payload({ id: "PDX-h2a-1" }), "2024-01-06T00:00:00.000Z"]);
  add(database, "tuition360_activity_records", ["id", "entity_id", "payload", "updated_at"], ["ACT-h2a-1", "STU-h2a-1", payload({ id: "ACT-h2a-1", occurredAt: "2024-01-06T00:00:00.000Z" }), "2024-01-06T00:00:00.000Z"]);

  return database;
}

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
