// Shared helpers for the H2 migration-upgrade test suite (tests/h2-migration-upgrade-*.test.mjs).
//
// Reuses the SAME local-SQLite migration-application mechanism already used
// by tests/t2-integrity-sqlite.test.mjs and tests/t6-migration-provenance.test.mjs:
// node:sqlite's DatabaseSync, each migration file applied inside its own
// BEGIN/COMMIT (rolling back on failure), in filename order. No new migration
// tooling is introduced here.
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

export const ALL_MIGRATIONS = [
  "0001_edutrack_snapshots.sql",
  "0002_tuition360_normalized.sql",
  "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql",
  "0005_t2_integrity_constraints.sql",
  "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql",
  "0008_t6_curriculum_reviews.sql",
  "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql",
  "0011_student_guardian_field_limits.sql",
  "0012_report_share_expiry.sql",
  "0013_take_home_notes.sql",
  "0014_q4_query_indexes.sql",
  "0015_dashboard_activity_index.sql",
];

// Milestone boundaries used by the H2 upgrade fixtures. Each is the
// zero-based count of migrations to apply to reach "just after milestone N,
// before the next migration" (i.e. ALL_MIGRATIONS.slice(0, count)).
export const MILESTONES = {
  // A: "early normalized schema" — right after 0002_tuition360_normalized.sql,
  // which is the migration that actually establishes the normalized table
  // set (literally named "normalized"). 0003 only adds two metadata columns
  // (is_primary, created_at) to the already-existing student_guardians
  // junction table, so it doesn't change what "normalized schema" means —
  // A is placed after 0002, matching the task's primary suggestion.
  A_early_normalized: 2,
  // B: "pre-review/report schema" — after 0007 (take-home assignment
  // support), before 0008 introduces reviewer_id/revision/provenance on
  // reviews and links reports to reviews.
  B_pre_review_report: 7,
  // C: "pre-next-curriculum schema" — after 0008 (curriculum reviews +
  // report provenance), before 0009 adds next-enrolment chaining.
  C_pre_next_curriculum: 8,
  // D: "pre-take-home-note schema" — after 0012 (report share expiry),
  // before 0013 drops tuition360_take_home_assignments and replaces it with
  // tuition360_take_home_notes.
  D_pre_take_home_note: 12,
  // E: "recent pre-RC schema" — after 0014 (Q4 query indexes), before 0015
  // (dashboard activity index) — the most recent milestone before current HEAD.
  E_recent_pre_rc: 14,
};

export async function readMigration(filename) {
  return readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
}

export async function applyMigration(database, filename) {
  const sql = await readMigration(filename);
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("BEGIN");
  try {
    database.exec(sql);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export async function applyMigrations(database, filenames) {
  for (const filename of filenames) {
    await applyMigration(database, filename);
  }
}

export async function applyMigrationRange(database, fromCountInclusive, toCountExclusiveEnd) {
  await applyMigrations(database, ALL_MIGRATIONS.slice(fromCountInclusive, toCountExclusiveEnd));
}

export function newDatabase() {
  return new DatabaseSync(":memory:");
}

export function add(database, table, columns, values) {
  database
    .prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
    .run(...values);
}

export function payload(value) {
  return JSON.stringify(value);
}

// Canonical H2-A historical fixture, shared with the E1 migration regression
// that must carry this exact pre-0004 payload-only screening provenance.
export async function seedMilestoneA(database) {
  await applyMigrationRange(database, 0, MILESTONES.A_early_normalized);

  add(database, "tuition360_schools", ["id", "payload", "updated_at"], ["SCH-h2a", payload({ id: "SCH-h2a", name: "Harborview Centre" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_staff_users", ["id", "school_id", "status", "payload", "updated_at"], ["STF-h2a-1", "SCH-h2a", "active", payload({ id: "STF-h2a-1", name: "T. Lim" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_students", ["id", "school_id", "teacher_id", "status", "payload", "updated_at"], ["STU-h2a-1", "SCH-h2a", "STF-h2a-1", "active", payload({ id: "STU-h2a-1", name: "A. Tan", schoolLevel: "Primary 3", notes: "Historical record from the early normalized schema." }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_guardians", ["id", "status", "payload", "updated_at"], ["GRD-h2a-1", "active", payload({ id: "GRD-h2a-1", name: "B. Tan", relationship: "Mother", email: "b.tan@example.invalid", phone: "+65 9000 0001" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_student_guardians", ["student_id", "guardian_id"], ["STU-h2a-1", "GRD-h2a-1"]);

  add(database, "tuition360_assessment_definitions", ["id", "school_id", "payload", "updated_at"], ["AD-h2a", "SCH-h2a", payload({ id: "AD-h2a", schoolId: "SCH-h2a", name: "Communication Assessment", description: "Historical screening assessment.", currentVersionId: "AV-h2a" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_assessment_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["AV-h2a", "AD-h2a", "published", 1, payload({
    id: "AV-h2a",
    definitionId: "AD-h2a",
    versionNumber: 1,
    status: "published",
    maxCriterionScore: 100,
    criteria: [
      { id: "communication", label: "Communication", weight: 0.5, guidance: "Communication responses." },
      { id: "motor", label: "Motor skills", weight: 0.5, guidance: "Motor coordination." },
    ],
    publishedAt: "2024-01-01T00:00:00.000Z",
  }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_definitions", ["id", "school_id", "payload", "updated_at"], ["RD-h2a", "SCH-h2a", payload({ id: "RD-h2a", schoolId: "SCH-h2a", name: "Placement Rubric", currentVersionId: "RV-h2a" }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_rubric_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["RV-h2a", "RD-h2a", "published", 1, payload({
    id: "RV-h2a",
    definitionId: "RD-h2a",
    versionNumber: 1,
    status: "published",
    thresholds: [
      { tier: "tier_a", minOverallScore: 70 },
      { tier: "tier_b", minOverallScore: 40 },
      { tier: "tier_c", minOverallScore: 0 },
    ],
    publishedAt: "2024-01-01T00:00:00.000Z",
  }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_definitions", ["id", "school_id", "payload", "updated_at"], ["CD-h2a", "SCH-h2a", payload({
    id: "CD-h2a",
    schoolId: "SCH-h2a",
    name: "Foundational Communication",
    code: "FC-H2A",
    description: "Foundational communication curriculum.",
    targetTier: "tier_a",
    relatedAssessmentDefinitionId: "AD-h2a",
    currentVersionId: "CV-h2a",
  }), "2024-01-01T00:00:00.000Z"]);
  add(database, "tuition360_curriculum_versions", ["id", "definition_id", "status", "version_number", "payload", "updated_at"], ["CV-h2a", "CD-h2a", "published", 1, payload({
    id: "CV-h2a",
    definitionId: "CD-h2a",
    versionNumber: 1,
    status: "published",
    midReviewLessonNumber: 1,
    expectedDurationWeeks: 4,
    finalReviewRequirements: "Complete the curriculum and final review.",
    publishedAt: "2024-01-01T00:00:00.000Z",
    lessonTemplateIds: [],
  }), "2024-01-01T00:00:00.000Z"]);

  // 0004 has not yet added the normalized recommendation and source columns;
  // the historical application payload used the canonical recommendation key.
  add(database, "tuition360_assessment_sessions", ["id", "student_id", "assessment_version_id", "rubric_version_id", "teacher_id", "status", "kind", "payload", "updated_at"], ["SES-h2a-screen", "STU-h2a-1", "AV-h2a", "RV-h2a", "STF-h2a-1", "completed", "screening", payload({
    id: "SES-h2a-screen",
    studentId: "STU-h2a-1",
    enrolmentId: null,
    kind: "screening",
    assessmentVersionId: "AV-h2a",
    rubricVersionId: "RV-h2a",
    teacherId: "STF-h2a-1",
    status: "completed",
    observations: "Historical completed screening.",
    criterionResults: [
      { criterionId: "communication", label: "Communication", weight: 0.5, score: 80 },
      { criterionId: "motor", label: "Motor skills", weight: 0.5, score: 70 },
    ],
    overallScore: 75,
    tierResult: "tier_a",
    completedAt: "2024-01-05T00:00:00.000Z",
    recommendationCurriculumVersionId: "CV-h2a",
  }), "2024-01-05T00:00:00.000Z"]);
  add(database, "tuition360_screening_results", ["id", "screening_session_id", "student_id", "criterion_id", "label", "weight", "score", "payload", "updated_at"], ["SCR-h2a-1", "SES-h2a-screen", "STU-h2a-1", "communication", "Communication", 0.5, 80, payload({}), "2024-01-05T00:00:00.000Z"]);
  add(database, "tuition360_screening_results", ["id", "screening_session_id", "student_id", "criterion_id", "label", "weight", "score", "payload", "updated_at"], ["SCR-h2a-2", "SES-h2a-screen", "STU-h2a-1", "motor", "Motor skills", 0.5, 70, payload({}), "2024-01-05T00:00:00.000Z"]);

  add(database, "tuition360_enrolments", ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "payload", "updated_at"], ["ENR-h2a-1", "STU-h2a-1", "CV-h2a", "STF-h2a-1", "in_progress", payload({
    id: "ENR-h2a-1",
    studentId: "STU-h2a-1",
    curriculumVersionId: "CV-h2a",
    teacherId: "STF-h2a-1",
    startDate: "2024-01-06",
    expectedCompletionDate: null,
    completedAt: null,
    status: "in_progress",
    createdAt: "2024-01-06T00:00:00.000Z",
    updatedAt: "2024-01-06T00:00:00.000Z",
    sourceScreeningId: "SES-h2a-screen",
    previousEnrolmentId: null,
    sourceReviewId: null,
  }), "2024-01-06T00:00:00.000Z"]);
  add(database, "tuition360_report_versions", ["id", "student_id", "enrolment_id", "curriculum_version_id", "status", "version_number", "payload", "updated_at"], ["RPV-h2a-1", "STU-h2a-1", "ENR-h2a-1", "CV-h2a", "current", 1, payload({
    id: "RPV-h2a-1",
    type: "screening_evaluation",
    status: "current",
    versionNumber: 1,
    studentId: "STU-h2a-1",
    enrolmentId: "ENR-h2a-1",
    sessionId: "SES-h2a-screen",
    curriculumVersionId: "CV-h2a",
    recommendationCurriculumDefinitionId: "CD-h2a",
    recommendationCurriculumVersionId: "CV-h2a",
    publishedAt: "2024-01-05T00:00:00.000Z",
  }), "2024-01-05T00:00:00.000Z"]);
  add(database, "tuition360_parent_report_access", ["id", "student_id", "guardian_id", "report_version_id", "status", "token_hash", "payload", "updated_at"], ["SHR-h2a-1", "STU-h2a-1", "GRD-h2a-1", "RPV-h2a-1", "sent", "hash-h2a-1", payload({
    id: "SHR-h2a-1",
    studentId: "STU-h2a-1",
    guardianId: "GRD-h2a-1",
    reportVersionId: "RPV-h2a-1",
    status: "sent",
    token: "",
    createdAt: "2024-01-05T00:00:00.000Z",
  }), "2024-01-05T00:00:00.000Z"]);
  add(database, "tuition360_parent_decisions", ["id", "student_id", "guardian_id", "report_version_id", "status", "payload", "updated_at"], ["PDX-h2a-1", "STU-h2a-1", "GRD-h2a-1", "RPV-h2a-1", "accepted", payload({
    id: "PDX-h2a-1",
    studentId: "STU-h2a-1",
    guardianId: "GRD-h2a-1",
    reportVersionId: "RPV-h2a-1",
    status: "accepted",
    decidedAt: "2024-01-06T00:00:00.000Z",
  }), "2024-01-06T00:00:00.000Z"]);
  add(database, "tuition360_activity_records", ["id", "entity_id", "payload", "updated_at"], ["ACT-h2a-1", "STU-h2a-1", payload({ id: "ACT-h2a-1", occurredAt: "2024-01-06T00:00:00.000Z" }), "2024-01-06T00:00:00.000Z"]);

  return database;
}

export function tableExists(database, name) {
  return Boolean(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

export function indexExists(database, name) {
  return Boolean(database.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get(name));
}

export function triggerExists(database, name) {
  return Boolean(database.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name));
}

export function rowCount(database, table) {
  return database.prepare(`SELECT count(*) AS count FROM ${table}`).get().count;
}

export function integrityCheck(database) {
  return database.prepare("PRAGMA integrity_check").all().map((row) => row.integrity_check ?? row.result);
}

export function foreignKeyCheck(database) {
  return database.prepare("PRAGMA foreign_key_check").all();
}
