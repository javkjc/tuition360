import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";

const migrationFiles = [
  "0001_edutrack_snapshots.sql",
  "0002_tuition360_normalized.sql",
  "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql",
  "0005_t2_integrity_constraints.sql",
  "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql",
  "0013_take_home_notes.sql",
];

async function applyMigrations(database) {
  for (const filename of migrationFiles) {
    const sql = await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
    database.exec("PRAGMA foreign_keys = ON");
    database.exec("BEGIN");
    try {
      for (const statement of sql.split(/;\s*(?:\n|$)/).map((item) => item.trim()).filter(Boolean)) database.exec(statement);
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }
}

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

function createAuditEventsTable(database) {
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
}

function auditStatement(database, id) {
  return d1(database).prepare(
    `INSERT INTO audit_events
      (id, actor_user_id, actor_label, actor_email, action, category, source, outcome,
       target_type, target_id, target_label, before_state, after_state, metadata, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, "STF-tan", "Teacher", null, "TAKE_HOME_NOTE_CREATED", "APPLICATION", "tuition360", "SUCCESS", "take_home_note", "THN-test", null, "{}", "{}", "{}", id, "2026-01-01T00:00:00.000Z");
}

async function seededDatabase() {
  const database = new DatabaseSync(":memory:");
  await applyMigrations(database);
  const repository = new D1EduTrackRepository(d1(database), FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "reports", "lessons"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  createAuditEventsTable(database);
  return { database, repository, seed };
}

async function createPersistedNote(database, repository, lessonSessionId = "ENR-j-2-LES-06", auditId = "audit-create") {
  const before = await repository.loadTakeHomeCommandSnapshot(lessonSessionId);
  const local = new EduTrackRepository(new MemoryStorageAdapter(before));
  new EduTrackService(local, "STF-tan").addTakeHomeNote(lessonSessionId, { note: "Practise the target words twice." });
  const after = local.getSnapshot();
  const note = after.takeHomeNotes[0];
  const activityRecords = after.activityRecords.filter((record) => !before.activityRecords.some((item) => item.id === record.id));
  const next = await repository.persistTakeHomeMutation({ note, activityRecords, expectedAssignmentRevision: 0 }, [auditStatement(database, auditId)]);
  assert.equal(next?.get("assignments"), 1);
  return note;
}

test("the old assignment table is gone and 0013 creates the minimal take-home notes table", async () => {
  const database = new DatabaseSync(":memory:");
  await applyMigrations(database);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.equal(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_take_home_assignments'").get(), undefined);
  const table = database.prepare("SELECT sql FROM sqlite_master WHERE name = 'tuition360_take_home_notes'").get().sql;
  assert.match(table, /FOREIGN KEY/);
  assert.doesNotMatch(table, /status/);
  assert.doesNotMatch(table, /assigned_at/);
  assert.doesNotMatch(table, /completed_at/);
  assert.throws(() => database.prepare("INSERT INTO tuition360_take_home_notes (id, student_id, enrolment_id, lesson_session_id, author_staff_id, note, created_at, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run("bad", "missing", "missing", "missing", "missing", "bad", "2026-01-01", "2026-01-01", "{}"), /FOREIGN KEY/);
});

test("real SQLite persists a targeted take-home note with atomic activity and audit", async () => {
  const { database, repository } = await seededDatabase();
  const note = await createPersistedNote(database, repository);
  const loaded = await repository.getTakeHomeNote(note.id);
  assert.deepEqual(loaded, note);
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_take_home_notes").get().count, 1);
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events").get().count, 1);
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_activity_records WHERE entity_id = ?").get(note.id).count, 1);
});

test("real SQLite rejects cross-student ownership and preserves note history on audit failure", async () => {
  const { database, repository } = await seededDatabase();
  const note = await createPersistedNote(database, repository);
  const swapped = { ...note, studentId: "STU-0002", updatedAt: "2026-01-01T00:00:00.001Z" };
  await assert.rejects(repository.persistTakeHomeMutation({ note: swapped, activityRecords: [], expectedAssignmentRevision: 1 }, [auditStatement(database, "audit-swap")]), /Invalid Tuition360 domain transition/);

  const before = await repository.getTakeHomeNote(note.id);
  const updated = { ...note, note: "Updated but audit must fail.", updatedAt: "2026-01-01T00:00:00.001Z" };
  await assert.rejects(repository.persistTakeHomeMutation({ note: updated, activityRecords: [], expectedAssignmentRevision: 1 }, [auditStatement(database, "audit-create")]), /UNIQUE|constraint/i);
  assert.deepEqual(await repository.getTakeHomeNote(note.id), before);
  assert.equal((await repository.readResource("assignments")).revision, 1);
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events").get().count, 1);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
});
