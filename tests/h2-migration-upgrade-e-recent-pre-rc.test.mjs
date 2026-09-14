// H2 migration upgrade fixture E: "recent pre-RC schema" milestone.
//
// Boundary: after 0014_q4_query_indexes.sql (14 migrations applied), before
// 0015_dashboard_activity_index.sql — the most recent milestone before
// current HEAD. Reached by applying 0001..0014 to a fresh database first
// (same ordering as fixture D), so this fixture is also unaffected by the
// 0011 bug documented in tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs.
//
// 0015 adds exactly one index (tuition360_activity_records_occurred_idx) and
// performs no data transformation at all, so this fixture's job is to prove
// that precisely: a byte-for-byte data snapshot taken before and after
// applying 0015 must be identical, on a rich dataset that exercises every
// later-era feature (staff identity link, field-limit-compliant student/
// guardian payloads, a full next-curriculum chain, and take-home notes
// under the current post-0013 model).
import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_MIGRATIONS, MILESTONES, applyMigrationRange, newDatabase, add, payload,
  rowCount, integrityCheck, foreignKeyCheck, indexExists,
} from "./h2-migration-shared.mjs";

const ALL_TABLES = [
  "tuition360_schools", "tuition360_staff_users", "tuition360_students", "tuition360_guardians",
  "tuition360_student_guardians", "tuition360_staff_identities",
  "tuition360_curriculum_definitions", "tuition360_curriculum_versions",
  "tuition360_enrolments", "tuition360_assessment_sessions", "tuition360_reviews",
  "tuition360_lesson_templates", "tuition360_lesson_sessions", "tuition360_take_home_notes",
  "tuition360_report_versions", "tuition360_parent_report_access", "tuition360_activity_records",
];

async function seedMilestoneE(database) {
  await applyMigrationRange(database, 0, MILESTONES.E_recent_pre_rc);

  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-h2e", payload({}), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-h2e", "SCH-h2e", "active", payload({}), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_identities", ["identity_user_id", "staff_id", "linked_at"], ["idp-h2e-1", "STF-h2e", "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-h2e", "SCH-h2e", "STF-h2e", "active", payload({ name: "I. Wong", schoolLevel: "Primary 6", notes: "" }), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_guardians", ["id", "status", "payload", "updated_at"], ["GRD-h2e", "active", payload({ name: "J. Wong", relationship: "Father", email: "j.wong@example.invalid", phone: "+65 9000 0005" }), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_student_guardians", ["student_id", "guardian_id", "is_primary", "created_at"], ["STU-h2e", "GRD-h2e", 1, "2024-05-01T00:00:00.000Z"]);

  add(database, "tuition360_assessment_definitions", ["id", "school_id", "payload", "updated_at"], ["AD-h2e", "SCH-h2e", payload({}), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_assessment_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["AV-h2e", "AD-h2e", "published", 1, payload({}), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_definitions", ["id", "school_id", "payload", "updated_at"], ["RD-h2e", "SCH-h2e", payload({}), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["RV-h2e", "RD-h2e", "published", 1, payload({}), "2024-05-01T00:00:00.000Z"]);

  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2e-1", "SCH-h2e", payload({}), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2e-1", "CD-h2e-1", "published", 1, payload({ status: "published" }), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2e-2", "SCH-h2e", payload({}), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2e-2", "CD-h2e-2", "published", 1, payload({ status: "published" }), "2024-05-01T00:00:00.000Z"]);

  // First (completed) enrolment, its lesson session, and its exact
  // completed-final-review/curriculum-completion-report chain.
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-h2e-1", "STU-h2e", "CV-h2e-1", "STF-h2e", "completed", payload({ completedAt: "2024-07-01T00:00:00.000Z" }), "2024-07-01T00:00:00.000Z"]);
  add(database, "tuition360_lesson_templates", ["id", "curriculum_version_id", "payload", "updated_at"], ["LT-h2e-1", "CV-h2e-1", payload({ order: 1 }), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_lesson_sessions", ["id", "enrolment_id", "student_id", "lesson_template_id", "status", "payload", "updated_at"], ["LES-h2e-1", "ENR-h2e-1", "STU-h2e", "LT-h2e-1", "completed", payload({ lessonOrder: 1 }), "2024-06-01T00:00:00.000Z"]);
  add(database, "tuition360_take_home_notes", ["id", "student_id", "enrolment_id", "lesson_session_id", "author_staff_id", "note", "created_at", "updated_at", "payload"],
    ["THN-h2e-1", "STU-h2e", "ENR-h2e-1", "LES-h2e-1", "STF-h2e", "Practice writing sentences nightly.", "2024-06-01T00:00:00.000Z", "2024-06-01T00:00:00.000Z", payload({})]);

  add(database, "tuition360_assessment_sessions", ["id", "student_id", "enrolment_id", "assessment_version_id", "rubric_version_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["SES-h2e-final", "STU-h2e", "ENR-h2e-1", "AV-h2e", "RV-h2e", "STF-h2e", "completed", "final_review", payload({ completedAt: "2024-07-01T00:00:00.000Z" }), "2024-07-01T00:00:00.000Z"]);
  add(database, "tuition360_reviews", [
    "id", "student_id", "enrolment_id", "curriculum_version_id", "session_id", "reviewer_id", "status", "kind",
    "revision", "created_at", "completed_at", "report_version_id", "payload", "updated_at",
  ], ["REV-h2e-final", "STU-h2e", "ENR-h2e-1", "CV-h2e-1", "SES-h2e-final", "STF-h2e", "completed", "final_review", 1, "2024-06-15T00:00:00.000Z", "2024-07-01T00:00:00.000Z", "RPV-h2e-1", payload({ completedAt: "2024-07-01T00:00:00.000Z" }), "2024-07-01T00:00:00.000Z"]);
  add(database, "tuition360_report_versions", [
    "id", "student_id", "enrolment_id", "curriculum_version_id", "session_id", "review_id", "status", "version_number", "payload", "updated_at",
  ], ["RPV-h2e-1", "STU-h2e", "ENR-h2e-1", "CV-h2e-1", "SES-h2e-final", "REV-h2e-final", "current", 1, payload({ type: "curriculum_completion", publishedAt: "2024-07-01T00:00:00.000Z" }), "2024-07-01T00:00:00.000Z"]);

  // Second (in-progress) enrolment, chained from the first via T7 next-curriculum provenance.
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "previous_enrolment_id", "source_review_id", "payload", "updated_at"], ["ENR-h2e-2", "STU-h2e", "CV-h2e-2", "STF-h2e", "enrolled", "ENR-h2e-1", "REV-h2e-final", payload({}), "2024-07-02T00:00:00.000Z"]);

  add(database, "tuition360_parent_report_access", ["id", "student_id", "guardian_id", "report_version_id", "status", "token_hash", "expires_at", "payload", "updated_at"], ["SHR-h2e-1", "STU-h2e", "GRD-h2e", "RPV-h2e-1", "sent", "hash-h2e-1", "2024-08-01T00:00:00.000Z", payload({}), "2024-07-01T00:00:00.000Z"]);
  add(database, "tuition360_activity_records", ["id", "entity_id", "payload", "updated_at"], ["ACT-h2e-1", "STU-h2e", payload({ occurredAt: "2024-07-02T00:00:00.000Z" }), "2024-07-02T00:00:00.000Z"]);
  add(database, "tuition360_activity_records", ["id", "entity_id", "payload", "updated_at"], ["ACT-h2e-2", "STU-h2e", payload({ occurredAt: "2024-06-01T00:00:00.000Z" }), "2024-06-01T00:00:00.000Z"]);

  return database;
}

function snapshot(database) {
  const dump = {};
  for (const table of ALL_TABLES) {
    dump[table] = database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  }
  return dump;
}

test("H2-E: fixture seeds cleanly under the recent pre-RC (post-0014) schema, including a full next-curriculum chain", async () => {
  const database = newDatabase();
  await seedMilestoneE(database);
  assert.deepEqual(foreignKeyCheck(database), []);
  assert.equal(database.prepare("SELECT previous_enrolment_id, source_review_id FROM tuition360_enrolments WHERE id = 'ENR-h2e-2'").get().previous_enrolment_id, "ENR-h2e-1");
});

test("H2-E: applying 0015 (dashboard activity index) is a pure additive index migration — byte-identical data before and after", async () => {
  const database = newDatabase();
  await seedMilestoneE(database);
  assert.equal(MILESTONES.E_recent_pre_rc, ALL_MIGRATIONS.length - 1, "fixture E boundary is exactly one migration before HEAD");

  const before = snapshot(database);
  const rowCountsBefore = new Map(ALL_TABLES.map((table) => [table, rowCount(database, table)]));

  await applyMigrationRange(database, MILESTONES.E_recent_pre_rc, ALL_MIGRATIONS.length);

  const after = snapshot(database);
  assert.deepEqual(after, before, "0015 must not mutate any existing row");
  for (const table of ALL_TABLES) {
    assert.equal(rowCount(database, table), rowCountsBefore.get(table), `${table} row count unchanged by 0015`);
  }

  assert.deepEqual(integrityCheck(database), ["ok"]);
  assert.deepEqual(foreignKeyCheck(database), []);
  assert.ok(indexExists(database, "tuition360_activity_records_occurred_idx"));

  // Provenance and field-limit constraints established by earlier
  // migrations remain valid and enforced after this final upgrade step.
  assert.equal(database.prepare("SELECT review_id FROM tuition360_report_versions WHERE id = 'RPV-h2e-1'").get().review_id, "REV-h2e-final");
  assert.equal(database.prepare("SELECT expires_at FROM tuition360_parent_report_access WHERE id = 'SHR-h2e-1'").get().expires_at, "2024-08-01T00:00:00.000Z");
  assert.throws(
    () => database.prepare("UPDATE tuition360_guardians SET payload = json_set(payload, '$.email', ?) WHERE id = 'GRD-h2e'").run("x".repeat(255) + "@example.invalid"),
    /CHECK/,
  );
  // The T7 provenance-immutability guard (0009) still protects the
  // historical source review from being altered post-upgrade.
  assert.throws(
    () => database.prepare("UPDATE tuition360_reviews SET status = 'due', completed_at = NULL WHERE id = 'REV-h2e-final'").run(),
    /T7 source review provenance is immutable/,
  );
});
