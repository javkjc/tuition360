// H2 migration upgrade fixture C: "pre-next-curriculum schema" milestone.
//
// Boundary: after 0008_t6_curriculum_reviews.sql (8 migrations applied),
// before 0009_t7_next_curriculum.sql adds enrolment chaining
// (previous_enrolment_id / source_review_id) and its provenance-guard
// triggers.
//
// Seeds a fully-completed enrolment (final review completed, exact
// curriculum-completion report linked via 0008's provenance backfill) —
// i.e. exactly the state a real "next curriculum" enrolment would chain
// from — under the 0008 schema shape (reviews already have reviewer_id/
// revision/created_at/completed_at). Verifies that after 0009 is applied,
// the new provenance-guard triggers correctly ACCEPT a next-enrolment built
// from this exact historical chain (proving the upgraded schema actually
// supports what T7 promises, not just that it doesn't crash), and that a
// deliberately mismatched chain is rejected.
//
// Like fixtures A and B, this fixture's rows are live FK references into
// tuition360_students by the time 0011 would run, so the continued upgrade
// is expected to stop there — see
// tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import {
  MILESTONES, applyMigrationRange, applyMigration, newDatabase, add, payload,
  rowCount, integrityCheck, foreignKeyCheck, triggerExists,
} from "./h2-migration-shared.mjs";

async function seedMilestoneC(database) {
  await applyMigrationRange(database, 0, MILESTONES.C_pre_next_curriculum);

  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-h2c", payload({}), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-h2c", "SCH-h2c", "active", payload({}), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-h2c", "SCH-h2c", "STF-h2c", "active", payload({ name: "E. Koh", schoolLevel: "Primary 5", notes: "" }), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_guardians", ["id", "status", "payload", "updated_at"], ["GRD-h2c", "active", payload({ name: "F. Koh", relationship: "Mother", email: "f.koh@example.invalid", phone: "+65 9000 0003" }), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_student_guardians", ["student_id", "guardian_id", "is_primary", "created_at"], ["STU-h2c", "GRD-h2c", 1, "2024-03-01T00:00:00.000Z"]);

  add(database, "tuition360_assessment_definitions", ["id", "school_id", "payload", "updated_at"], ["AD-h2c", "SCH-h2c", payload({}), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_assessment_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["AV-h2c", "AD-h2c", "published", 1, payload({}), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_definitions", ["id", "school_id", "payload", "updated_at"], ["RD-h2c", "SCH-h2c", payload({}), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["RV-h2c", "RD-h2c", "published", 1, payload({}), "2024-03-01T00:00:00.000Z"]);

  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2c-1", "SCH-h2c", payload({}), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2c-1", "CD-h2c-1", "published", 1, payload({}), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2c-2", "SCH-h2c", payload({}), "2024-03-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2c-2", "CD-h2c-2", "published", 1, payload({ status: "published" }), "2024-03-01T00:00:00.000Z"]);

  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-h2c-1", "STU-h2c", "CV-h2c-1", "STF-h2c", "completed", payload({ completedAt: "2024-06-01T00:00:00.000Z" }), "2024-06-01T00:00:00.000Z"]);

  add(database, "tuition360_assessment_sessions", ["id", "student_id", "enrolment_id", "assessment_version_id", "rubric_version_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["SES-h2c-final", "STU-h2c", "ENR-h2c-1", "AV-h2c", "RV-h2c", "STF-h2c", "completed", "final_review", payload({ completedAt: "2024-06-01T00:00:00.000Z" }), "2024-06-01T00:00:00.000Z"]);

  // Both directions of the 0008 review<->report provenance link are set
  // explicitly here (this fixture seeds directly under the post-0008 shape
  // rather than re-running 0008's backfill).
  add(database, "tuition360_reviews", [
    "id", "student_id", "enrolment_id", "curriculum_version_id", "session_id", "reviewer_id", "status", "kind",
    "revision", "created_at", "completed_at", "report_version_id", "payload", "updated_at",
  ], ["REV-h2c-final", "STU-h2c", "ENR-h2c-1", "CV-h2c-1", "SES-h2c-final", "STF-h2c", "completed", "final_review", 1, "2024-05-01T00:00:00.000Z", "2024-06-01T00:00:00.000Z", "RPV-h2c-1", payload({ completedAt: "2024-06-01T00:00:00.000Z" }), "2024-06-01T00:00:00.000Z"]);

  add(database, "tuition360_report_versions", [
    "id", "student_id", "enrolment_id", "curriculum_version_id", "session_id", "review_id", "status", "version_number", "payload", "updated_at",
  ], ["RPV-h2c-1", "STU-h2c", "ENR-h2c-1", "CV-h2c-1", "SES-h2c-final", "REV-h2c-final", "current", 1, payload({ type: "curriculum_completion", publishedAt: "2024-06-01T00:00:00.000Z" }), "2024-06-01T00:00:00.000Z"]);

  add(database, "tuition360_activity_records", ["id", "entity_id", "payload", "updated_at"], ["ACT-h2c-1", "STU-h2c", payload({ occurredAt: "2024-06-01T00:00:00.000Z" }), "2024-06-01T00:00:00.000Z"]);

  return database;
}

const HISTORICAL_TABLES = [
  "tuition360_students", "tuition360_guardians", "tuition360_curriculum_versions", "tuition360_enrolments",
  "tuition360_assessment_sessions", "tuition360_reviews", "tuition360_report_versions", "tuition360_activity_records",
];

test("H2-C: fixture seeds cleanly under the pre-next-curriculum (post-0008) schema", async () => {
  const database = newDatabase();
  await seedMilestoneC(database);
  assert.equal(rowCount(database, "tuition360_reviews"), 1);
  assert.equal(database.prepare("SELECT review_id FROM tuition360_report_versions WHERE id = 'RPV-h2c-1'").get().review_id, "REV-h2c-final");
});

test("H2-C: 0009 adds next-curriculum provenance columns/triggers without touching history, and the upgraded schema correctly accepts a valid chained enrolment and rejects a mismatched one", async () => {
  const database = newDatabase();
  await seedMilestoneC(database);
  const before = new Map(HISTORICAL_TABLES.map((table) => [table, rowCount(database, table)]));

  await applyMigration(database, "0009_t7_next_curriculum.sql");

  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count preserved across 0009`);
  }
  assert.deepEqual(foreignKeyCheck(database), []);
  assert.ok(triggerExists(database, "tuition360_next_enrolment_insert_guard"));
  assert.ok(triggerExists(database, "tuition360_next_enrolment_update_guard"));

  // The historical enrolment/review/report chain seeded above is exactly the
  // shape T7's insert guard requires: a valid next-curriculum enrolment
  // chained from it must be accepted post-upgrade.
  assert.doesNotThrow(() => database.prepare(`
    INSERT INTO tuition360_enrolments
      (id, student_id, curriculum_version_id, teacher_id, status, previous_enrolment_id, source_review_id, payload, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("ENR-h2c-2", "STU-h2c", "CV-h2c-2", "STF-h2c", "enrolled", "ENR-h2c-1", "REV-h2c-final", payload({}), "2024-06-02T00:00:00.000Z"));
  assert.equal(database.prepare("SELECT previous_enrolment_id, source_review_id FROM tuition360_enrolments WHERE id = 'ENR-h2c-2'").get().previous_enrolment_id, "ENR-h2c-1");

  // A next enrolment claiming to chain from a review that isn't an exact,
  // completed final review for the SAME previous enrolment/curriculum must
  // be rejected by the same guard.
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2c-3", "SCH-h2c", payload({}), "2024-06-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2c-3", "CD-h2c-3", "published", 1, payload({}), "2024-06-01T00:00:00.000Z"]);
  assert.throws(() => database.prepare(`
    INSERT INTO tuition360_enrolments
      (id, student_id, curriculum_version_id, teacher_id, status, previous_enrolment_id, source_review_id, payload, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("ENR-h2c-bad", "STU-h2c", "CV-h2c-3", "STF-h2c", "enrolled", "ENR-h2c-2", "REV-h2c-final", payload({}), "2024-06-02T00:00:00.000Z"),
    /T7 next enrolment requires exact completed source provenance/);
});

test("H2-C: upgrading from the pre-next-curriculum schema through 0010 preserves history; continuing into 0011 hits the known FK-rebuild bug", async () => {
  const database = newDatabase();
  await seedMilestoneC(database);
  const before = new Map(HISTORICAL_TABLES.map((table) => [table, rowCount(database, table)]));

  await applyMigrationRange(database, MILESTONES.C_pre_next_curriculum, 10);

  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count preserved across 0009..0010`);
  }
  assert.deepEqual(integrityCheck(database), ["ok"]);
  assert.deepEqual(foreignKeyCheck(database), []);
  assert.ok(database.prepare("SELECT 1 FROM tuition360_staff_identities WHERE staff_id = ?").get("STF-h2c") === undefined, "0010 adds the table but does not fabricate identity links");

  await assert.rejects(applyMigrationRange(database, 10, 11), /FOREIGN KEY constraint failed/);
  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count unchanged after the rejected 0011 attempt`);
  }
});
