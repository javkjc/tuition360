// H2 migration upgrade fixture D: "pre-take-home-note schema" milestone.
//
// Boundary: after 0012_report_share_expiry.sql (12 migrations applied),
// before 0013_take_home_notes.sql DROPS tuition360_take_home_assignments
// entirely and replaces it with tuition360_take_home_notes.
//
// Unlike fixtures A/B/C, this milestone is reached by applying migrations
// 0001..0012 to a FRESH (empty) database first and seeding afterwards — the
// same order every other test in this repo already uses — so this fixture
// does NOT hit the 0011 drop-then-rename FK-rebuild bug documented in
// tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs (0011 runs before
// any data exists). The full upgrade to HEAD (0015) is expected to succeed
// cleanly, and this fixture is the one that most directly exercises 0013's
// intentional, undocumented-in-schema DROP TABLE data loss.
import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_MIGRATIONS, MILESTONES, applyMigrationRange, newDatabase, add, payload,
  tableExists, rowCount, integrityCheck, foreignKeyCheck, indexExists,
} from "./h2-migration-shared.mjs";

async function seedMilestoneD(database) {
  await applyMigrationRange(database, 0, MILESTONES.D_pre_take_home_note);

  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-h2d", payload({}), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-h2d", "SCH-h2d", "active", payload({}), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-h2d", "SCH-h2d", "STF-h2d", "active", payload({ name: "G. Lee", schoolLevel: "Primary 2", notes: "" }), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_guardians", ["id", "status", "payload", "updated_at"], ["GRD-h2d", "active", payload({ name: "H. Lee", relationship: "Mother", email: "h.lee@example.invalid", phone: "+65 9000 0004" }), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_student_guardians", ["student_id", "guardian_id", "is_primary", "created_at"], ["STU-h2d", "GRD-h2d", 1, "2024-04-01T00:00:00.000Z"]);

  add(database, "tuition360_staff_identities", ["identity_user_id", "staff_id", "linked_at"], ["idp-h2d-1", "STF-h2d", "2024-04-01T00:00:00.000Z"]);

  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2d", "SCH-h2d", payload({}), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2d", "CD-h2d", "published", 1, payload({ status: "published" }), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-h2d", "STU-h2d", "CV-h2d", "STF-h2d", "in_progress", payload({}), "2024-04-02T00:00:00.000Z"]);

  add(database, "tuition360_lesson_templates", ["id", "curriculum_version_id", "payload", "updated_at"], ["LT-h2d-1", "CV-h2d", payload({ order: 1 }), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_lesson_templates", ["id", "curriculum_version_id", "payload", "updated_at"], ["LT-h2d-2", "CV-h2d", payload({ order: 2 }), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_lesson_sessions", ["id", "enrolment_id", "student_id", "lesson_template_id", "status", "payload", "updated_at"], ["LES-h2d-1", "ENR-h2d", "STU-h2d", "LT-h2d-1", "completed", payload({ lessonOrder: 1 }), "2024-04-08T00:00:00.000Z"]);
  add(database, "tuition360_lesson_sessions", ["id", "enrolment_id", "student_id", "lesson_template_id", "status", "payload", "updated_at"], ["LES-h2d-2", "ENR-h2d", "STU-h2d", "LT-h2d-2", "completed", payload({ lessonOrder: 2 }), "2024-04-15T00:00:00.000Z"]);

  // Old take-home assignment model: one still outstanding, one completed.
  add(database, "tuition360_take_home_assignments", ["id", "student_id", "enrolment_id", "lesson_session_id", "title", "instructions", "status", "assigned_by_staff_id", "assigned_at", "created_at", "updated_at", "payload"],
    ["THA-h2d-1", "STU-h2d", "ENR-h2d", "LES-h2d-1", "Addition practice", "Complete worksheet pages 4-5.", "assigned", "STF-h2d", "2024-04-08T00:00:00.000Z", "2024-04-08T00:00:00.000Z", "2024-04-08T00:00:00.000Z", payload({})]);
  add(database, "tuition360_take_home_assignments", ["id", "student_id", "enrolment_id", "lesson_session_id", "title", "instructions", "status", "assigned_by_staff_id", "assigned_at", "completed_at", "created_at", "updated_at", "payload"],
    ["THA-h2d-2", "STU-h2d", "ENR-h2d", "LES-h2d-2", "Reading log", "Read for 15 minutes and log the title.", "completed", "STF-h2d", "2024-04-15T00:00:00.000Z", "2024-04-20T00:00:00.000Z", "2024-04-15T00:00:00.000Z", "2024-04-20T00:00:00.000Z", payload({})]);

  add(database, "tuition360_report_versions", ["id", "student_id", "enrolment_id", "status", "version_number", "payload", "updated_at"], ["RPV-h2d-1", "STU-h2d", "ENR-h2d", "current", 1, payload({ type: "screening_evaluation" }), "2024-04-01T00:00:00.000Z"]);
  // report share already carries expires_at as NOT NULL post-0012.
  add(database, "tuition360_parent_report_access", ["id", "student_id", "guardian_id", "report_version_id", "status", "token_hash", "expires_at", "payload", "updated_at"], ["SHR-h2d-1", "STU-h2d", "GRD-h2d", "RPV-h2d-1", "sent", "hash-h2d-1", "2024-05-01T00:00:00.000Z", payload({}), "2024-04-01T00:00:00.000Z"]);
  add(database, "tuition360_activity_records", ["id", "entity_id", "payload", "updated_at"], ["ACT-h2d-1", "STU-h2d", payload({ occurredAt: "2024-04-20T00:00:00.000Z" }), "2024-04-20T00:00:00.000Z"]);

  return database;
}

const SURVIVING_TABLES = [
  "tuition360_schools", "tuition360_staff_users", "tuition360_students", "tuition360_guardians",
  "tuition360_staff_identities", "tuition360_curriculum_versions", "tuition360_enrolments",
  "tuition360_lesson_templates", "tuition360_lesson_sessions", "tuition360_report_versions",
  "tuition360_parent_report_access", "tuition360_activity_records",
];

test("H2-D: fixture seeds cleanly under the pre-take-home-note (post-0012) schema", async () => {
  const database = newDatabase();
  await seedMilestoneD(database);
  assert.equal(rowCount(database, "tuition360_take_home_assignments"), 2);
});

test("H2-D: upgrading from the pre-take-home-note schema to HEAD (0015) preserves unrelated history, passes integrity checks, and DROPS take-home assignments as 0013 intends", async () => {
  const database = newDatabase();
  await seedMilestoneD(database);
  const before = new Map(SURVIVING_TABLES.map((table) => [table, rowCount(database, table)]));
  const assignmentsBefore = rowCount(database, "tuition360_take_home_assignments");
  assert.equal(assignmentsBefore, 2);

  await applyMigrationRange(database, MILESTONES.D_pre_take_home_note, ALL_MIGRATIONS.length);

  for (const table of SURVIVING_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count preserved across 0013..0015`);
  }
  assert.deepEqual(integrityCheck(database), ["ok"]);
  assert.deepEqual(foreignKeyCheck(database), []);

  // 0013: the two historical take-home assignments (one outstanding, one
  // completed) are unrecoverably gone — DROP TABLE, no backfill into notes.
  // This is intentional product simplification per 0013's own comment, but
  // it IS real, irreversible data loss for any pre-existing assignment
  // history, worth calling out explicitly here.
  assert.equal(tableExists(database, "tuition360_take_home_assignments"), false);
  assert.ok(tableExists(database, "tuition360_take_home_notes"));
  assert.equal(rowCount(database, "tuition360_take_home_notes"), 0, "no backfill: historical assignments are simply gone");

  // Everything else from this milestone is untouched: lesson sessions the
  // assignments used to reference are still present and unaffected.
  assert.equal(database.prepare("SELECT status FROM tuition360_lesson_sessions WHERE id = 'LES-h2d-1'").get().status, "completed");
  assert.equal(database.prepare("SELECT status FROM tuition360_lesson_sessions WHERE id = 'LES-h2d-2'").get().status, "completed");

  // Field-limit CHECK constraints from 0011 (already in effect since this
  // milestone starts after 0012) remain enforced on the historical student row.
  assert.throws(
    () => database.prepare("UPDATE tuition360_students SET payload = json_set(payload, '$.name', ?) WHERE id = 'STU-h2d'").run("x".repeat(161)),
    /CHECK/,
  );

  // Representative later indexes exist.
  assert.ok(indexExists(database, "tuition360_activity_records_occurred_idx"));
  assert.ok(indexExists(database, "tuition360_reports_enrolment_idx"));
  assert.ok(indexExists(database, "tuition360_take_home_notes_lesson_idx"));

  // Staff identity link (0010) survived untouched.
  assert.equal(database.prepare("SELECT staff_id FROM tuition360_staff_identities WHERE identity_user_id = 'idp-h2d-1'").get().staff_id, "STF-h2d");
});
