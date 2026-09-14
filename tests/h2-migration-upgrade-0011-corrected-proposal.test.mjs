// M1 Option A regression test: proves the non-authoritative corrected-0011
// proposal (tests/fixtures/0011-corrected-proposal.sql — see that file's
// header for the full rationale) actually fixes the genuine bug documented
// in tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs, without
// weakening any of the guarantees the authoritative migrations/0011 file
// enforces.
//
// This test does NOT touch migrations/0011_student_guardian_field_limits.sql.
// It applies migrations 0001-0010 from the authoritative migrations/
// directory, then applies the fixture SQL text in place of the authoritative
// 0011, then continues with the authoritative 0012-0015 on top — proving the
// corrected body is a legitimate drop-in replacement that the rest of the
// migration chain does not need to know about.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  applyMigrations, newDatabase, add, payload,
  foreignKeyCheck, integrityCheck, rowCount, ALL_MIGRATIONS,
} from "./h2-migration-shared.mjs";

// Unlike applyMigration() in h2-migration-shared.mjs, this does NOT wrap the
// file in an external BEGIN/COMMIT: the fixture is self-transactional (opens
// its own BEGIN/COMMIT around the FK-sensitive section) and requires a
// connection that starts in default autocommit mode, because SQLite's
// `PRAGMA foreign_keys` is a no-op once a transaction is already open — see
// the fixture file's header comment for the full explanation. If the fixture
// SQL throws mid-file, SQLite has already left any transaction IT opened
// rolled back automatically (execution stops, and no COMMIT was reached), so
// no separate rollback call is needed or possible here.
async function applyCorrectedProposal(database) {
  const sql = await readFile(new URL("./fixtures/0011-corrected-proposal.sql", import.meta.url), "utf8");
  database.exec(sql);
}

test("Option A: corrected-0011 proposal succeeds (instead of throwing) for the exact populated, fully-consistent database that trips the authoritative 0011", async () => {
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
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-bug", "STU-bug", "CV-bug", "STF-bug", "in_progress", payload({}), "2024-01-01T00:00:00.000Z"]);

  assert.deepEqual(foreignKeyCheck(database), [], "data is fully consistent before the corrected proposal runs");

  await applyCorrectedProposal(database);

  assert.deepEqual(foreignKeyCheck(database), [], "PRAGMA foreign_key_check clean after the corrected proposal");
  assert.deepEqual(integrityCheck(database), ["ok"], "PRAGMA integrity_check clean after the corrected proposal");
  assert.equal(database.prepare("SELECT count(*) AS c FROM tuition360_students").get().c, 1, "student row preserved");
  assert.equal(database.prepare("SELECT count(*) AS c FROM tuition360_enrolments").get().c, 1, "referencing enrolment row preserved");
  assert.equal(database.prepare("SELECT id FROM tuition360_students").get().id, "STU-bug", "student id preserved (not regenerated)");
  assert.equal(
    database.prepare("SELECT student_id FROM tuition360_enrolments WHERE id = 'ENR-bug'").get().student_id,
    "STU-bug",
    "existing FK reference from enrolment to student still resolves correctly (not silently orphaned)",
  );
});

test("Option A: corrected-0011 proposal still rejects genuinely oversized historical data (does not weaken the field-limit guard)", async () => {
  const database = newDatabase();
  await applyMigrations(database, [
    "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
    "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
    "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
    "0010_staff_identity_link.sql",
  ]);
  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-big", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-big", "SCH-big", "active", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-big", "SCH-big", "STF-big", "active", payload({ name: "X".repeat(200), schoolLevel: "P3", notes: "" }), "2024-01-01T00:00:00.000Z"]);

  await assert.rejects(applyCorrectedProposal(database), /NOT NULL constraint failed/);
  // Rollback left the pre-existing (oversized-but-pre-0011-valid) row untouched.
  assert.equal(database.prepare("SELECT count(*) AS c FROM tuition360_students").get().c, 1);
});

test("Option A: full chain 0001-0010 + corrected-0011-proposal + authoritative 0012-0015 reaches HEAD schema cleanly from populated pre-0011 data", async () => {
  const database = newDatabase();
  await applyMigrations(database, [
    "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
    "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
    "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
    "0010_staff_identity_link.sql",
  ]);

  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-full", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-full", "SCH-full", "active", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-full", "SCH-full", "STF-full", "active", payload({ name: "Full Chain", schoolLevel: "P4", notes: "" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_guardians", ["id", "student_id", "status", "payload", "updated_at"], ["GRD-full", "STU-full", "active", payload({ name: "Guardian", relationship: "Mother", email: "g@example.invalid", phone: "+65 9000 0000" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-full", "SCH-full", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-full", "CD-full", "published", 1, payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-full", "STU-full", "CV-full", "STF-full", "in_progress", payload({}), "2024-01-01T00:00:00.000Z"]);

  await applyCorrectedProposal(database);
  await applyMigrations(database, ["0012_report_share_expiry.sql", "0013_take_home_notes.sql", "0014_q4_query_indexes.sql", "0015_dashboard_activity_index.sql"]);

  assert.deepEqual(foreignKeyCheck(database), []);
  assert.deepEqual(integrityCheck(database), ["ok"]);
  assert.equal(rowCount(database, "tuition360_students"), 1);
  assert.equal(rowCount(database, "tuition360_guardians"), 1);
  assert.equal(rowCount(database, "tuition360_enrolments"), 1);
  assert.equal(database.prepare("SELECT expires_at FROM tuition360_parent_report_access").all().length, 0);
  // Sanity: this exercises the same migration count as ALL_MIGRATIONS (10 base + 1 proposal + 4 tail == full chain).
  assert.equal(ALL_MIGRATIONS.length, 15);
});
