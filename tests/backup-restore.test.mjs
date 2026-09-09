// L3 — local backup/export/restore rehearsal. Disposable local SQLite files
// only (no Cloudflare, no live D1) — see scripts/backup/backup-restore.mjs
// and scripts/backup/README.md for the runbook this proves out.

import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm, readFile, writeFile, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import {
  backupDatabase, createMigratedFileDatabase, EXPECTED_TABLES, restoreBackup, snapshotTables, verifyBackup,
} from "../scripts/backup/backup-restore.mjs";

function d1(database) {
  return {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() { const result = database.prepare(sql).run(...values); return { success: true, meta: { changes: Number(result.changes ?? 0) } }; },
        raw() { return []; },
      });
      return { ...statement([]), bind(...values) { return statement(values); }, raw() { return []; } };
    },
    async batch(statements) {
      database.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function withTempDir(run) {
  const dir = await mkdtemp(path.join(tmpdir(), "tuition360-backup-"));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function seededSourceDatabase(dir) {
  const sourcePath = path.join(dir, "source.sqlite");
  const database = await createMigratedFileDatabase(sourcePath);
  const applicationD1 = d1(database);
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  const order = ["students", "curricula", "screenings", "enrolments", "lessons", "assignments", "reviews", "reports"];
  for (const resource of order) {
    const revision = await repository.replaceResource(extractTuition360Resource(seed, resource), 0);
    assert.notEqual(revision, null, `seeding ${resource} failed`);
  }
  return { sourcePath, database, applicationD1 };
}

test("backup verification passes for a healthy backup: integrity, FK check, migration level, table counts", async () => {
  await withTempDir(async (dir) => {
    const { sourcePath, database } = await seededSourceDatabase(dir);
    const backupPath = path.join(dir, "backup.sqlite");
    backupDatabase(database, backupPath);

    const report = verifyBackup(backupPath);
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.deepEqual(report.integrityCheck, ["ok"]);
    assert.deepEqual(report.foreignKeyViolations, []);
    assert.deepEqual(report.missingTables, []);
    assert.equal(report.migrationLevelOk, true);
    assert.ok(report.tableCounts.tuition360_students > 0);
    void sourcePath;
  });
});

test("restore into a fresh database succeeds, and application reads (golden-journey style) work against it", async () => {
  await withTempDir(async (dir) => {
    const { database } = await seededSourceDatabase(dir);
    const backupPath = path.join(dir, "backup.sqlite");
    backupDatabase(database, backupPath);
    const targetPath = path.join(dir, "restored.sqlite");
    const restored = await restoreBackup(backupPath, targetPath);

    // Fresh integrity checks on the restored (not the backup) file.
    const integrity = restored.prepare("PRAGMA integrity_check").all();
    assert.deepEqual(integrity.map((row) => row.integrity_check), ["ok"]);
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);

    // Real application-level reads through the repository, not just raw SQL —
    // proves the restored data is actually operational, not just byte-identical.
    const repository = new D1EduTrackRepository(d1(restored), FULL_ACCESS_SCOPE);
    const students = await repository.readResource("students");
    assert.ok(students.payload.students.length > 0, "student roster is readable after restore");
    const curricula = await repository.readResource("curricula");
    assert.ok(curricula.payload.curriculumVersions.length > 0, "curriculum/version history is readable after restore");
    const reports = await repository.readResource("reports");
    assert.ok(Array.isArray(reports.payload.reportVersions), "report reads work after restore");
    const reviews = await repository.readResource("reviews");
    assert.ok(Array.isArray(reviews.payload.reviews), "review/next-curriculum chain data is readable after restore");
  });
});

test("round-trip: backup then restore produces semantically identical authoritative table contents", async () => {
  await withTempDir(async (dir) => {
    const { database } = await seededSourceDatabase(dir);
    const before = snapshotTables(database);

    const backupPath = path.join(dir, "backup.sqlite");
    backupDatabase(database, backupPath);
    const targetPath = path.join(dir, "restored.sqlite");
    const restored = await restoreBackup(backupPath, targetPath);
    const after = snapshotTables(restored);

    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
    for (const table of Object.keys(before)) {
      assert.deepEqual(after[table], before[table], `table ${table} differs after backup/restore round-trip`);
    }
  });
});

test("failure: a corrupted backup fails verification and restore refuses it, not silently accepting partial recovery", async () => {
  await withTempDir(async (dir) => {
    const { database } = await seededSourceDatabase(dir);
    const backupPath = path.join(dir, "backup.sqlite");
    backupDatabase(database, backupPath);

    // Corrupt the file: overwrite a chunk in the middle with garbage bytes,
    // well past the header, so SQLite still recognizes it as a database file
    // but its page structure is broken.
    const bytes = await readFile(backupPath);
    const corrupted = Buffer.from(bytes);
    const offset = Math.floor(corrupted.length / 2);
    for (let i = 0; i < 200 && offset + i < corrupted.length; i += 1) corrupted[offset + i] = 0xff;
    await writeFile(backupPath, corrupted);

    const report = verifyBackup(backupPath);
    assert.equal(report.ok, false);

    const targetPath = path.join(dir, "restored.sqlite");
    await assert.rejects(() => restoreBackup(backupPath, targetPath), /refusing to restore an unverified backup/);
  });
});

test("failure: an incomplete/truncated backup fails verification and restore refuses it", async () => {
  await withTempDir(async (dir) => {
    const { database } = await seededSourceDatabase(dir);
    const backupPath = path.join(dir, "backup.sqlite");
    backupDatabase(database, backupPath);
    const { size } = await import("node:fs").then((fs) => fs.promises.stat(backupPath));
    await truncate(backupPath, Math.floor(size / 3));

    const report = verifyBackup(backupPath);
    assert.equal(report.ok, false);
    const targetPath = path.join(dir, "restored.sqlite");
    await assert.rejects(() => restoreBackup(backupPath, targetPath), /refusing to restore an unverified backup/);
  });
});

test("failure: a backup at the wrong (older) migration level is rejected, not silently accepted as current", async () => {
  await withTempDir(async (dir) => {
    // Build a database at an OLDER migration level (missing the later
    // migrations, including the one that creates the freshness marker table).
    const olderPath = path.join(dir, "older.sqlite");
    const olderDatabase = new DatabaseSync(olderPath);
    olderDatabase.exec("PRAGMA foreign_keys = ON");
    const { MIGRATION_FILES } = await import("../scripts/backup/backup-restore.mjs");
    const olderCount = MIGRATION_FILES.indexOf("0012_report_share_expiry.sql") + 1;
    assert.ok(olderCount > 0 && olderCount < MIGRATION_FILES.length, "test fixture assumption about migration ordering broke");
    for (const filename of MIGRATION_FILES.slice(0, olderCount)) {
      olderDatabase.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
    }
    const backupPath = path.join(dir, "backup.sqlite");
    backupDatabase(olderDatabase, backupPath);

    const report = verifyBackup(backupPath);
    assert.equal(report.ok, false);
    assert.equal(report.migrationLevelOk, false);
    const targetPath = path.join(dir, "restored.sqlite");
    await assert.rejects(() => restoreBackup(backupPath, targetPath), /predates the current schema/);
  });
});

test("failure: a backup missing an expected table is rejected", async () => {
  await withTempDir(async (dir) => {
    const { database } = await seededSourceDatabase(dir);
    const backupPath = path.join(dir, "backup.sqlite");
    backupDatabase(database, backupPath);

    const tampered = new DatabaseSync(backupPath);
    tampered.exec("PRAGMA foreign_keys = OFF");
    tampered.exec("DROP TABLE tuition360_reviews");
    tampered.close();

    const report = verifyBackup(backupPath);
    assert.equal(report.ok, false);
    assert.deepEqual(report.missingTables, ["tuition360_reviews"]);
    const targetPath = path.join(dir, "restored.sqlite");
    await assert.rejects(() => restoreBackup(backupPath, targetPath), /missing table\(s\): tuition360_reviews/);
  });
});

test("failure: a foreign-key violation in the backup is caught by verification", async () => {
  await withTempDir(async (dir) => {
    const { database } = await seededSourceDatabase(dir);
    const backupPath = path.join(dir, "backup.sqlite");
    backupDatabase(database, backupPath);

    const tampered = new DatabaseSync(backupPath);
    // Clone an existing, fully-valid enrolment row and repoint its
    // student_id at a student that doesn't exist — bypassing FK enforcement
    // for this one statement so the violation actually lands in the file
    // (otherwise SQLite would simply refuse the write outright). This
    // exercises the real column set instead of hand-crafting one that could
    // drift from the schema.
    tampered.exec("PRAGMA foreign_keys = OFF");
    const existing = tampered.prepare("SELECT * FROM tuition360_enrolments LIMIT 1").get();
    assert.ok(existing, "fixture assumption broke: seed data has no enrolments to clone");
    const columns = Object.keys(existing);
    const clone = { ...existing, id: "ENR-orphan-fk", student_id: "STU-does-not-exist" };
    const placeholders = columns.map(() => "?").join(", ");
    tampered.prepare(`INSERT INTO tuition360_enrolments (${columns.join(", ")}) VALUES (${placeholders})`).run(...columns.map((column) => clone[column]));
    tampered.close();

    const report = verifyBackup(backupPath);
    assert.equal(report.ok, false);
    assert.ok(report.foreignKeyViolations.length > 0, "expected the orphaned enrolment to surface as a foreign key violation");
    const targetPath = path.join(dir, "restored.sqlite");
    await assert.rejects(() => restoreBackup(backupPath, targetPath), /foreign key violation/);
  });
});

test("EXPECTED_TABLES stays in sync with what the migrations actually create (fails loudly if a table is added/renamed without updating the backup unit)", async () => {
  await withTempDir(async (dir) => {
    const { database } = await seededSourceDatabase(dir);
    const actualTables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'tuition360_%'").all().map((row) => row.name).sort();
    assert.deepEqual([...EXPECTED_TABLES].sort(), actualTables, "EXPECTED_TABLES in scripts/backup/backup-restore.mjs is out of sync with the actual migrated schema — update it (see the file's 3.1 comment)");
  });
});
