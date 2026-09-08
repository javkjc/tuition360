import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { getStudentProgress } from "../app/data/progress.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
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
  "0014_q4_query_indexes.sql",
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

function d1(database, observedSql = []) {
  return {
    prepare(sql) {
      observedSql.push(sql);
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

async function seededRepository() {
  const database = new DatabaseSync(":memory:");
  await applyMigrations(database);
  const observedSql = [];
  const repository = new D1EduTrackRepository(d1(database, observedSql), FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "reports", "lessons", "reviews"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  observedSql.length = 0;
  return { database, repository, observedSql };
}

test("SQLite progress snapshot isolates a student and its enrolments", async () => {
  const { database, repository } = await seededRepository();
  const snapshot = await repository.loadStudentProgressSnapshot("STU-0001");
  assert.deepEqual(snapshot.students.map((student) => student.id), ["STU-0001"]);
  assert.deepEqual(snapshot.enrolments.map((enrolment) => enrolment.id), ["ENR-j-1", "ENR-j-2", "ENR-j-3"]);
  assert.equal(snapshot.lessonSessions.length, 24);
  assert.ok(snapshot.lessonSessions.every((lesson) => lesson.studentId === "STU-0001"));
  assert.ok(snapshot.curriculumVersions.every((version) => ["CV-fcp-a-v3", "CV-fdp-b-v2", "CV-acp-c-v1"].includes(version.id)));
  assert.equal(snapshot.takeHomeNotes.length, 0);
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE student_id = ?").get("STU-0002").count, 0);
});

test("SQLite enrolment progress preserves the historical pinned version and record boundary", async () => {
  const { database, repository } = await seededRepository();
  const snapshot = await repository.loadEnrolmentProgressSnapshot("ENR-j-1");
  assert.deepEqual(snapshot.enrolments.map((enrolment) => enrolment.id), ["ENR-j-1"]);
  assert.deepEqual(snapshot.curriculumVersions.map((version) => version.id), ["CV-fcp-a-v3"]);
  assert.equal(snapshot.lessonSessions.length, 12);
  assert.ok(snapshot.lessonSessions.every((lesson) => lesson.enrolmentId === "ENR-j-1"));
  assert.ok(snapshot.reviews.every((review) => review.enrolmentId === "ENR-j-1"));
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ?").get("ENR-j-2").count, 12);
});

test("SQLite progress reads can use the existing ownership indexes", async () => {
  const { database } = await seededRepository();
  const plans = [
    database.prepare("EXPLAIN QUERY PLAN SELECT id, payload FROM tuition360_enrolments WHERE student_id IN (?)").all("STU-0001"),
    database.prepare("EXPLAIN QUERY PLAN SELECT id, payload FROM tuition360_lesson_sessions WHERE enrolment_id IN (?)").all("ENR-j-2"),
    database.prepare("EXPLAIN QUERY PLAN SELECT id, payload FROM tuition360_take_home_notes WHERE enrolment_id IN (?)").all("ENR-j-2"),
  ];
  const details = plans.flat().map((row) => row.detail ?? "").join(" ");
  assert.match(details, /enrolments_student_idx/);
  assert.match(details, /lesson_sessions_enrolment_idx/);
  assert.match(details, /take_home_notes_enrolment_idx/);
});

test("SQLite adds query indexes for scoped progress reads", async () => {
  const { database } = await seededRepository();
  const plans = [
    database.prepare("EXPLAIN QUERY PLAN SELECT id, payload FROM tuition360_activity_records WHERE student_id IN (?) ORDER BY json_extract(payload, '$.occurredAt') DESC, id").all("STU-0001"),
    database.prepare("EXPLAIN QUERY PLAN SELECT id, payload FROM tuition360_report_versions WHERE enrolment_id IN (?)").all("ENR-j-1"),
  ];
  const details = plans.flat().map((row) => row.detail ?? "").join(" ");
  assert.match(details, /activity_records_student_occurred_idx/);
  assert.match(details, /reports_enrolment_idx/);
});

test("SQLite review detail reads only the review bundle", async () => {
  const { repository, observedSql } = await seededRepository();
  const bundle = await repository.getReviewBundle("REV-j-e1-mid");
  assert.equal(bundle?.review.id, "REV-j-e1-mid");
  const selectTables = observedSql
    .filter((sql) => sql.startsWith("SELECT"))
    .map((sql) => sql.match(/FROM (tuition360_[a-z_]+)/)?.[1] ?? "");
  assert.deepEqual(selectTables.sort(), [
    "tuition360_assessment_sessions",
    "tuition360_report_versions",
    "tuition360_reviews",
  ]);
});

test("resource reads do not repeat the dashboard activity collection", async () => {
  const { repository, observedSql } = await seededRepository();
  const response = await repository.readResource("reports");
  assert.equal(response.payload.activityRecords.length, 0);
  assert.equal(observedSql.some((sql) => sql.includes("tuition360_activity_records")), false);
});

test("demo and migrated SQLite progress projections share the same semantics", async () => {
  const { repository } = await seededRepository();
  const demo = getStudentProgress(buildSeedDatabase(), "STU-0001");
  const production = getStudentProgress(await repository.loadStudentProgressSnapshot("STU-0001"), "STU-0001");
  const contract = (progress) => ({
    screeningId: progress.screening?.session.id ?? null,
    currentEnrolmentId: progress.currentEnrolment?.enrolment.id ?? null,
    currentVersionId: progress.currentEnrolment?.curriculumVersion.id ?? null,
    lessons: progress.currentEnrolment?.lessonsProgress ?? null,
    takeHomeNotes: progress.currentEnrolment?.takeHomeNotesSummary ?? null,
    readyForReview: progress.currentEnrolment?.readyForReview ?? false,
    journeyStage: progress.journeyStage,
  });

  assert.deepEqual(contract(production), contract(demo));
});
