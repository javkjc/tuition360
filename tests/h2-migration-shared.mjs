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
