import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { applyMigrationFile } from "../packages/zeren-test-harness/src/database.mjs";

const beforeT6 = [
  "0001_edutrack_snapshots.sql",
  "0002_tuition360_normalized.sql",
  "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql",
  "0005_t2_integrity_constraints.sql",
  "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql",
];

const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);

// Thin Tuition360-specific wrapper over the generic @zeren/test-harness
// migration-application helper — this file's own migration list is its
// concern, not the harness's. `applyMigrationFile` already applies each
// file transactionally (BEGIN/COMMIT/ROLLBACK), matching this suite's
// assert.rejects-on-rollback expectations.
async function apply(database, filenames) {
  database.exec("PRAGMA foreign_keys = ON");
  for (const filename of filenames) {
    await applyMigrationFile(database, new URL(filename, MIGRATIONS_DIR));
  }
}

function add(database, table, columns, values) {
  database.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...values);
}

async function legacyDatabase({ reportType = "curriculum_completion", reportCurriculumVersionId = null, extraReview = false, reportSessionId = "SES-legacy-final" } = {}) {
  const database = new DatabaseSync(":memory:");
  await apply(database, beforeT6);
  const payload = (value) => JSON.stringify(value);
  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-legacy", payload({ id: "SCH-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-legacy", "SCH-legacy", "active", payload({ id: "STF-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-legacy", "SCH-legacy", "STF-legacy", "active", payload({ id: "STU-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_assessment_definitions", ["id", "school_id", "payload", "updated_at"], ["AD-legacy", "SCH-legacy", payload({ id: "AD-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_assessment_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["AV-legacy", "AD-legacy", "published", 1, payload({ id: "AV-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_definitions", ["id", "school_id", "payload", "updated_at"], ["RD-legacy", "SCH-legacy", payload({ id: "RD-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["RV-legacy", "RD-legacy", "published", 1, payload({ id: "RV-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-legacy", "SCH-legacy", payload({ id: "CD-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-legacy", "CD-legacy", "published", 1, payload({ id: "CV-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-legacy", "STU-legacy", "CV-legacy", "STF-legacy", "in_progress", payload({ id: "ENR-legacy" }), "2026-09-01T00:00:00.000Z"]);
  add(database, "tuition360_assessment_sessions", ["id", "student_id", "enrolment_id", "assessment_version_id", "rubric_version_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["SES-legacy-final", "STU-legacy", "ENR-legacy", "AV-legacy", "RV-legacy", "STF-legacy", "completed", "final_review", payload({ id: "SES-legacy-final", completedAt: "2026-09-01T00:00:00.000Z" }), "2026-09-01T00:00:00.000Z"]);
  const reviewValues = ["REV-legacy-final", "STU-legacy", "ENR-legacy", "CV-legacy", "SES-legacy-final", "STF-legacy", "completed", "final_review", payload({ id: "REV-legacy-final", createdAt: "2026-08-01T00:00:00.000Z", completedAt: "2026-09-01T00:00:00.000Z" }), "2026-09-01T00:00:00.000Z"];
  add(database, "tuition360_reviews", ["id", "student_id", "enrolment_id", "curriculum_version_id", "session_id", "teacher_id", "status", "kind", "payload", "updated_at"], reviewValues);
  if (extraReview) add(database, "tuition360_reviews", ["id", "student_id", "enrolment_id", "curriculum_version_id", "session_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["REV-legacy-final-2", ...reviewValues.slice(1)]);
  add(database, "tuition360_report_versions", ["id", "student_id", "enrolment_id", "curriculum_version_id", "session_id", "status", "version_number", "payload", "updated_at"], ["RPV-legacy", "STU-legacy", "ENR-legacy", reportCurriculumVersionId, reportSessionId, "current", 1, payload({ id: "RPV-legacy", type: reportType, publishedAt: "2026-09-01T00:00:00.000Z" }), "2026-09-01T00:00:00.000Z"]);
  await apply(database, ["0008_t6_curriculum_reviews.sql"]);
  return database;
}

test("0008 backfills exact curriculum-completion review provenance", async () => {
  const database = await legacyDatabase();
  assert.equal(database.prepare("SELECT review_id FROM tuition360_report_versions WHERE id = ?").get("RPV-legacy").review_id, "REV-legacy-final");
  assert.equal(database.prepare("SELECT report_version_id FROM tuition360_reviews WHERE id = ?").get("REV-legacy-final").report_version_id, "RPV-legacy");
});

test("0008 rejects unmatched or wrong-version curriculum-completion reports", async () => {
  await assert.rejects(legacyDatabase({ reportSessionId: "SES-missing" }), /T6 migration|constraint/i);
  await assert.rejects(legacyDatabase({ reportCurriculumVersionId: "CV-wrong" }), /T6 migration|constraint/i);
});

test("0008 does not attach a non-curriculum report and rejects ambiguous final reviews", async () => {
  const screening = await legacyDatabase({ reportType: "screening_evaluation" });
  assert.equal(screening.prepare("SELECT review_id FROM tuition360_report_versions WHERE id = ?").get("RPV-legacy").review_id, null);
  await assert.rejects(legacyDatabase({ extraReview: true }), /UNIQUE|constraint/i);
});
