// L3 — local backup/export/restore rehearsal, infrastructure-neutral (no
// Cloudflare/D1 involved — disposable local SQLite files only, per the task
// brief). Real sqlite-safe backup (VACUUM INTO, a single consistent-snapshot
// statement — never a raw file copy of a database that might have writes
// in flight) + real verification + real restore-into-fresh-db.

import { DatabaseSync } from "node:sqlite";
import { copyFile, readFile } from "node:fs/promises";
import { MIGRATION_FILES } from "../perf/harness.mjs";

export { MIGRATION_FILES };

/**
 * 3.1 — what a Tuition360 backup unit actually is: every tuition360_* table
 * this schema currently defines, at the current migration level (all 15
 * files in MIGRATION_FILES applied), captured as a single consistent
 * snapshot. This list was captured empirically (open a fresh :memory: DB,
 * apply every migration, list sqlite_master) rather than hand-maintained —
 * see scripts/backup/README.md for how to regenerate it if a migration adds
 * or renames a table. Deliberately scoped to Tuition360's own domain
 * tables, not @zeren/reusable-auth's identity tables (users/roles/
 * permissions/audit_events) — those are a separate concern with their own
 * migration set and are out of scope for this local rehearsal; a real
 * production backup would need to cover both.
 */
export const EXPECTED_TABLES = [
  "tuition360_activity_records", "tuition360_assessment_definitions", "tuition360_assessment_sessions",
  "tuition360_assessment_versions", "tuition360_curriculum_definitions", "tuition360_curriculum_versions",
  "tuition360_enrolments", "tuition360_guardians", "tuition360_lesson_sessions", "tuition360_lesson_templates",
  "tuition360_parent_decisions", "tuition360_parent_report_access", "tuition360_report_versions",
  "tuition360_resource_revisions", "tuition360_reviews", "tuition360_rubric_definitions",
  "tuition360_rubric_versions", "tuition360_schools", "tuition360_screening_results", "tuition360_snapshots",
  "tuition360_staff_identities", "tuition360_staff_users", "tuition360_student_guardians", "tuition360_students",
  "tuition360_take_home_notes",
];

/**
 * A table only created by one of the later migrations (0013 of 15) — used
 * as a cheap freshness marker: if it's missing, the backup predates the
 * current migration level, which is exactly the "wrong migration level"
 * failure case 3.6 asks for. (tuition360_resource_revisions, from an
 * earlier migration, wouldn't catch that — it exists at older schema
 * levels too.)
 */
export const MIGRATION_LEVEL_MARKER_TABLE = "tuition360_take_home_notes";

/** Creates a fresh, file-backed, fully-migrated Tuition360 database at `path`. File-backed (not :memory:) because VACUUM INTO needs a real source to snapshot from. */
export async function createMigratedFileDatabase(path) {
  const database = new DatabaseSync(path);
  database.exec("PRAGMA foreign_keys = ON");
  for (const filename of MIGRATION_FILES) {
    database.exec(await readFile(new URL(`../../migrations/${filename}`, import.meta.url), "utf8"));
  }
  return database;
}

/**
 * 3.2 — safe local backup via SQLite's own VACUUM INTO: a single atomic
 * statement that produces a complete, defragmented, consistent snapshot of
 * the source database as of the moment it runs, even if other connections
 * hold read locks. Never copy the live .sqlite file's bytes directly —
 * a file-level copy while WAL/journal writes are in flight can capture a
 * torn, inconsistent snapshot; VACUUM INTO can't.
 */
export function backupDatabase(sourceDatabase, backupPath) {
  sourceDatabase.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
}

/**
 * 3.3 — backup verification. Opens the backup independently (never trusts
 * the source connection's view of it) and checks:
 *  - PRAGMA integrity_check — page-level structural corruption
 *  - PRAGMA foreign_key_check — orphaned rows / broken references
 *  - every expected table is present, at the expected migration level
 *  - a row count per table, for the caller to compare against what it expects
 * Returns a report rather than throwing, so callers (including the failure-
 * case tests) can inspect exactly what's wrong rather than parsing an error
 * message.
 */
export function verifyBackup(path) {
  let database;
  try {
    database = new DatabaseSync(path, { readOnly: true });
  } catch (error) {
    return { ok: false, opened: false, reason: `backup file could not be opened as a database: ${error.message}` };
  }
  try {
    // A structurally corrupt/truncated file can make ANY statement against
    // it — including the integrity check itself — throw rather than return
    // a result row, so this whole probe is wrapped: a thrown error here is
    // itself proof the backup is unusable, not a code bug to propagate.
    let integrityCheck;
    try {
      integrityCheck = database.prepare("PRAGMA integrity_check").all().map((row) => row.integrity_check ?? String(Object.values(row)[0]));
    } catch (error) {
      return { ok: false, opened: true, reason: `integrity_check could not run: ${error.message}`, integrityCheck: [error.message], foreignKeyViolations: [], missingTables: [], migrationLevelOk: false, tableCounts: {} };
    }
    if (integrityCheck.length !== 1 || integrityCheck[0] !== "ok") {
      return { ok: false, opened: true, integrityCheck, foreignKeyViolations: [], missingTables: [], migrationLevelOk: false, tableCounts: {} };
    }
    const foreignKeyViolations = database.prepare("PRAGMA foreign_key_check").all();
    const existingTables = new Set(
      database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name),
    );
    const missingTables = EXPECTED_TABLES.filter((table) => !existingTables.has(table));
    const migrationLevelOk = existingTables.has(MIGRATION_LEVEL_MARKER_TABLE);
    const tableCounts = Object.fromEntries(
      EXPECTED_TABLES.filter((table) => existingTables.has(table))
        .map((table) => [table, database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count]),
    );
    const ok = foreignKeyViolations.length === 0 && missingTables.length === 0 && migrationLevelOk;
    return { ok, opened: true, integrityCheck, foreignKeyViolations, missingTables, migrationLevelOk, tableCounts };
  } finally {
    database.close();
  }
}

/**
 * 3.4 — restore into a fresh database. Refuses (throws, naming exactly what
 * failed) rather than silently accepting a partial/corrupt backup — see
 * 3.6: "Restore should fail clearly. Do not silently accept partial
 * recovery." The verification report is attached to the thrown error so a
 * caller doesn't have to re-verify to find out why.
 */
export async function restoreBackup(backupPath, targetPath) {
  const report = verifyBackup(backupPath);
  if (!report.ok) {
    const error = new Error(`refusing to restore an unverified backup: ${describeFailure(report)}`);
    error.verification = report;
    throw error;
  }
  await copyFile(backupPath, targetPath);
  return new DatabaseSync(targetPath);
}

function describeFailure(report) {
  if (!report.opened) return report.reason;
  const problems = [];
  if (report.integrityCheck.length !== 1 || report.integrityCheck[0] !== "ok") problems.push(`integrity_check: ${report.integrityCheck.join("; ")}`);
  if (report.foreignKeyViolations.length > 0) problems.push(`${report.foreignKeyViolations.length} foreign key violation(s)`);
  if (report.missingTables.length > 0) problems.push(`missing table(s): ${report.missingTables.join(", ")}`);
  if (!report.migrationLevelOk) problems.push(`missing migration-level marker table (${MIGRATION_LEVEL_MARKER_TABLE}) — backup predates the current schema`);
  return problems.join(" | ") || "unknown";
}

/** 3.1/3.5 — snapshot of every authoritative table's rows, for round-trip equality comparison. Order-independent (sorted by id) since row order isn't semantically meaningful. */
export function snapshotTables(database, tables = EXPECTED_TABLES) {
  const snapshot = {};
  const existing = new Set(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
  for (const table of tables) {
    if (!existing.has(table)) continue;
    const columns = database.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
    const orderColumn = columns.includes("id") ? "id" : columns[0];
    snapshot[table] = database.prepare(`SELECT * FROM ${table} ORDER BY ${orderColumn}`).all();
  }
  return snapshot;
}
