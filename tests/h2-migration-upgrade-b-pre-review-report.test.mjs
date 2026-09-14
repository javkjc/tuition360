// H2 migration upgrade fixture B: "pre-review/report schema" milestone.
//
// Boundary: after 0007_t4_take_home_support.sql (7 migrations applied),
// before 0008_t6_curriculum_reviews.sql introduces reviewer_id/revision/
// created_at/completed_at on reviews and links report_versions to reviews.
//
// Seeds a lesson-foundation-era reviews table (mid_review/final_review,
// status scheduled/due/completed, no reviewer_id/revision/provenance
// columns yet — those are 0008's job), a take-home assignment under the old
// (pre-0013) assignment model, and a report intended to become a
// curriculum-completion report once 0008 links it to the matching final
// review. This directly extends the exact scenario
// tests/t6-migration-provenance.test.mjs already covers for the single
// 0007->0008 step, but carries it through the FULL remaining upgrade to
// HEAD — except that, like fixture A, the path is blocked at 0011 by the
// genuine bug documented in
// tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs, since this
// fixture's enrolment/session/report rows are live FK references into
// tuition360_students by the time 0011 runs.
import assert from "node:assert/strict";
import test from "node:test";
import {
  MILESTONES, applyMigrationRange, applyMigration, newDatabase, add, payload,
  rowCount, integrityCheck, foreignKeyCheck, indexExists,
} from "./h2-migration-shared.mjs";

async function seedMilestoneB(database) {
  await applyMigrationRange(database, 0, MILESTONES.B_pre_review_report);

  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-h2b", payload({}), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-h2b", "SCH-h2b", "active", payload({}), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-h2b", "SCH-h2b", "STF-h2b", "active", payload({ name: "C. Ong", schoolLevel: "Primary 4", notes: "Pre-review-schema history." }), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_guardians", ["id", "status", "payload", "updated_at"], ["GRD-h2b", "active", payload({ name: "D. Ong", relationship: "Father", email: "d.ong@example.invalid", phone: "+65 9000 0002" }), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_student_guardians", ["student_id", "guardian_id", "is_primary", "created_at"], ["STU-h2b", "GRD-h2b", 1, "2024-02-01T00:00:00.000Z"]);

  add(database, "tuition360_assessment_definitions", ["id", "school_id", "payload", "updated_at"], ["AD-h2b", "SCH-h2b", payload({}), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_assessment_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["AV-h2b", "AD-h2b", "published", 1, payload({}), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_definitions", ["id", "school_id", "payload", "updated_at"], ["RD-h2b", "SCH-h2b", payload({}), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["RV-h2b", "RD-h2b", "published", 1, payload({}), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2b", "SCH-h2b", payload({}), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2b", "CD-h2b", "published", 1, payload({}), "2024-02-01T00:00:00.000Z"]);

  add(database, "tuition360_assessment_sessions", ["id", "student_id", "assessment_version_id", "rubric_version_id", "teacher_id", "status", "kind", "recommendation_curriculum_version_id", "payload", "updated_at"], ["SES-h2b-screen", "STU-h2b", "AV-h2b", "RV-h2b", "STF-h2b", "completed", "screening", "CV-h2b", payload({}), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "source_screening_id", "payload", "updated_at"], ["ENR-h2b", "STU-h2b", "CV-h2b", "STF-h2b", "in_progress", "SES-h2b-screen", payload({}), "2024-02-02T00:00:00.000Z"]);

  add(database, "tuition360_lesson_templates", ["id", "curriculum_version_id", "payload", "updated_at"], ["LT-h2b-1", "CV-h2b", payload({ order: 1 }), "2024-02-01T00:00:00.000Z"]);
  add(database, "tuition360_lesson_sessions", ["id", "enrolment_id", "student_id", "lesson_template_id", "status", "payload", "updated_at"], ["LES-h2b-1", "ENR-h2b", "STU-h2b", "LT-h2b-1", "completed", payload({ lessonOrder: 1 }), "2024-02-08T00:00:00.000Z"]);

  add(database, "tuition360_take_home_assignments", ["id", "student_id", "enrolment_id", "lesson_session_id", "instructions", "status", "assigned_by_staff_id", "assigned_at", "created_at", "updated_at", "payload"], ["THA-h2b-1", "STU-h2b", "ENR-h2b", "LES-h2b-1", "Practice counting to 20 nightly.", "assigned", "STF-h2b", "2024-02-08T00:00:00.000Z", "2024-02-08T00:00:00.000Z", "2024-02-08T00:00:00.000Z", payload({})]);

  add(database, "tuition360_assessment_sessions", ["id", "student_id", "enrolment_id", "assessment_version_id", "rubric_version_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["SES-h2b-final", "STU-h2b", "ENR-h2b", "AV-h2b", "RV-h2b", "STF-h2b", "completed", "final_review", payload({ completedAt: "2024-05-01T00:00:00.000Z" }), "2024-05-01T00:00:00.000Z"]);
  // Pre-0008 reviews table: no reviewer_id/revision/created_at/completed_at
  // columns yet, and curriculum_version_id is historically left unset here
  // (to exercise 0008's COALESCE(review.curriculum_version_id, enrolment.curriculum_version_id) backfill).
  add(database, "tuition360_reviews", ["id", "student_id", "enrolment_id", "session_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["REV-h2b-mid", "STU-h2b", "ENR-h2b", null, "STF-h2b", "completed", "mid_review", payload({ dueAfterLessonOrder: 5, completedAt: "2024-03-15T00:00:00.000Z" }), "2024-03-15T00:00:00.000Z"]);
  add(database, "tuition360_reviews", ["id", "student_id", "enrolment_id", "session_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["REV-h2b-final", "STU-h2b", "ENR-h2b", "SES-h2b-final", "STF-h2b", "completed", "final_review", payload({ dueAfterLessonOrder: 10, completedAt: "2024-05-01T00:00:00.000Z", createdAt: "2024-04-01T00:00:00.000Z" }), "2024-05-01T00:00:00.000Z"]);

  add(database, "tuition360_report_versions", ["id", "student_id", "enrolment_id", "session_id", "status", "version_number", "payload", "updated_at"], ["RPV-h2b-1", "STU-h2b", "ENR-h2b", "SES-h2b-final", "current", 1, payload({ type: "curriculum_completion", publishedAt: "2024-05-01T00:00:00.000Z" }), "2024-05-01T00:00:00.000Z"]);

  add(database, "tuition360_parent_report_access", ["id", "student_id", "guardian_id", "report_version_id", "status", "token_hash", "payload", "updated_at"], ["SHR-h2b-1", "STU-h2b", "GRD-h2b", "RPV-h2b-1", "sent", "hash-h2b-1", payload({}), "2024-05-01T00:00:00.000Z"]);
  add(database, "tuition360_activity_records", ["id", "entity_id", "payload", "updated_at"], ["ACT-h2b-1", "STU-h2b", payload({ occurredAt: "2024-05-01T00:00:00.000Z" }), "2024-05-01T00:00:00.000Z"]);

  return database;
}

const HISTORICAL_TABLES = [
  "tuition360_students", "tuition360_guardians", "tuition360_curriculum_versions", "tuition360_enrolments",
  "tuition360_lesson_templates", "tuition360_lesson_sessions", "tuition360_take_home_assignments",
  "tuition360_reviews", "tuition360_report_versions", "tuition360_parent_report_access", "tuition360_activity_records",
];

test("H2-B: fixture seeds cleanly under the pre-review/report (post-0007) schema", async () => {
  const database = newDatabase();
  await seedMilestoneB(database);
  assert.equal(rowCount(database, "tuition360_reviews"), 2);
  assert.equal(rowCount(database, "tuition360_take_home_assignments"), 1);
});

test("H2-B: 0008 rebuilds reviews and backfills exact curriculum-completion report<->review provenance", async () => {
  const database = newDatabase();
  await seedMilestoneB(database);
  const before = new Map(HISTORICAL_TABLES.map((table) => [table, rowCount(database, table)]));

  await applyMigration(database, "0008_t6_curriculum_reviews.sql");

  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count preserved across 0008`);
  }
  assert.deepEqual(foreignKeyCheck(database), []);

  // curriculum_version_id backfilled onto the review via COALESCE from the enrolment.
  assert.equal(database.prepare("SELECT curriculum_version_id, reviewer_id, revision FROM tuition360_reviews WHERE id = 'REV-h2b-mid'").get().curriculum_version_id, "CV-h2b");
  assert.equal(database.prepare("SELECT reviewer_id FROM tuition360_reviews WHERE id = 'REV-h2b-mid'").get().reviewer_id, "STF-h2b");

  // Bidirectional provenance link established for the curriculum_completion report.
  assert.equal(database.prepare("SELECT review_id FROM tuition360_report_versions WHERE id = 'RPV-h2b-1'").get().review_id, "REV-h2b-final");
  assert.equal(database.prepare("SELECT report_version_id FROM tuition360_reviews WHERE id = 'REV-h2b-final'").get().report_version_id, "RPV-h2b-1");
});

test("H2-B: upgrading from the pre-review/report schema through 0010 preserves history; continuing into 0011 hits the known FK-rebuild bug", async () => {
  const database = newDatabase();
  await seedMilestoneB(database);
  const before = new Map(HISTORICAL_TABLES.map((table) => [table, rowCount(database, table)]));

  await applyMigrationRange(database, MILESTONES.B_pre_review_report, 10);

  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count preserved across 0008..0010`);
  }
  assert.deepEqual(integrityCheck(database), ["ok"]);
  assert.deepEqual(foreignKeyCheck(database), []);
  assert.ok(indexExists(database, "tuition360_reviews_final_enrolment_uq"));
  assert.ok(indexExists(database, "tuition360_enrolments_previous_enrolment_idx"));

  // See tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs: this
  // fixture's enrolment/session/report rows are live FK references into
  // tuition360_students, so 0011 fails at COMMIT the same way fixture A's does.
  await assert.rejects(applyMigrationRange(database, 10, 11), /FOREIGN KEY constraint failed/);
  for (const table of HISTORICAL_TABLES) {
    assert.equal(rowCount(database, table), before.get(table), `${table} row count unchanged after the rejected 0011 attempt`);
  }
});
