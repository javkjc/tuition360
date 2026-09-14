// H2 migration failure-safety test: a malformed historical precondition must
// make the upgrade fail loudly (throw), not silently produce bad data.
//
// Scenario: migrations/0011_student_guardian_field_limits.sql adds a CHECK
// constraint enforcing length(json_extract(payload, '$.name')) <= 160 on
// tuition360_students (and analogous limits on tuition360_guardians). A
// database carrying a pre-existing student whose name already exceeds that
// limit (perfectly valid under every earlier schema, since no such limit
// existed before 0011) must not be silently accepted into the rebuilt table
// with a now-violated CHECK constraint, and must not be silently truncated
// either — the migration should refuse to proceed at all until the bad data
// is fixed.
//
// This fixture deliberately keeps NO other table holding a live foreign key
// into tuition360_students (no enrolments/sessions/reports/etc.), which
// isolates this from the unrelated, separately-pinned bug in
// tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs — that bug fires
// from DROPping a table with live incoming references, regardless of
// whether the data itself is otherwise valid; this test's data has no such
// references at all, so any failure here is coming from the length-limit
// guard specifically, not the unrelated FK-counter issue.
import assert from "node:assert/strict";
import test from "node:test";
import { applyMigration, applyMigrations, newDatabase, add, payload, tableExists } from "./h2-migration-shared.mjs";

const PRE_0011_MIGRATIONS = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql",
];

async function seedWithOversizedStudentName(database) {
  await applyMigrations(database, PRE_0011_MIGRATIONS);
  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-fail", payload({}), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-fail", "SCH-fail", "active", payload({}), "2024-01-01T00:00:00.000Z"]);
  // 161 characters — one over 0011's limit. Nothing before 0011 rejects this.
  const oversizedName = "N".repeat(161);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"],
    ["STU-fail", "SCH-fail", "STF-fail", "active", payload({ name: oversizedName, schoolLevel: "Primary 1", notes: "" }), "2024-01-01T00:00:00.000Z"]);
  return { database, oversizedName };
}

test("H2 failure path: 0011's length-limit guard rejects a pre-existing over-limit student name instead of silently truncating or accepting it", async () => {
  const database = newDatabase();
  const { oversizedName } = await seedWithOversizedStudentName(database);

  // Sanity: this row was perfectly legal under every migration up to 0010 —
  // no earlier migration constrains payload.name length at all.
  assert.equal(JSON.parse(database.prepare("SELECT payload FROM tuition360_students WHERE id = 'STU-fail'").get().payload).name.length, 161);

  await assert.rejects(
    applyMigration(database, "0011_student_guardian_field_limits.sql"),
    /NOT NULL|constraint/i,
  );

  // Fails loudly: the transactional wrapper rolled back completely. The
  // schema was not partially rebuilt (no _v2 table left behind, original
  // table name intact) and the offending data is untouched, not truncated.
  assert.ok(tableExists(database, "tuition360_students"));
  assert.equal(tableExists(database, "tuition360_students_v2"), false);
  const row = database.prepare("SELECT payload FROM tuition360_students WHERE id = 'STU-fail'").get();
  assert.equal(JSON.parse(row.payload).name, oversizedName, "the oversized name is preserved verbatim, not silently truncated");
  assert.equal(JSON.parse(row.payload).name.length, 161);
});

test("H2 failure path: fixing the oversized name before retrying lets 0011 succeed (retry is possible, not a dead end)", async () => {
  const database = newDatabase();
  await seedWithOversizedStudentName(database);
  await assert.rejects(applyMigration(database, "0011_student_guardian_field_limits.sql"), /NOT NULL|constraint/i);

  database.prepare("UPDATE tuition360_students SET payload = json_set(payload, '$.name', ?) WHERE id = 'STU-fail'").run("N".repeat(160));
  await applyMigration(database, "0011_student_guardian_field_limits.sql");
  assert.equal(database.prepare("SELECT count(*) AS c FROM tuition360_students").get().c, 1);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);

  // The now-in-effect CHECK constraint also rejects a NEW over-limit write directly.
  assert.throws(
    () => database.prepare("UPDATE tuition360_students SET payload = json_set(payload, '$.name', ?) WHERE id = 'STU-fail'").run("N".repeat(161)),
    /CHECK/,
  );
});
