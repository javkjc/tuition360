import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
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
  "0008_t6_curriculum_reviews.sql",
];

async function applyMigrations(database) {
  for (const filename of migrationFiles) {
    const sql = await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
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
}

function d1(database, failAfter = null, stats = null) {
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
      if (stats) stats.lastBatchLength = statements.length;
      database.exec("BEGIN");
      try {
        const results = [];
        for (const [index, statement] of statements.entries()) {
          results.push(await statement.run());
          if (failAfter !== null && index + 1 === failAfter) throw new Error("injected T6 persistence failure");
        }
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function d1ReviewRace(database) {
  const base = d1(database);
  let raced = false;
  return {
    prepare: base.prepare,
    async batch(statements) {
      if (!raced) {
        raced = true;
        database.prepare("UPDATE tuition360_resource_revisions SET revision = revision + 1 WHERE resource_key = ?").run("tuition360:reviews");
        throw new Error("injected concurrent review update");
      }
      return base.batch(statements);
    },
  };
}

function auditStatement(database, id) {
  return database.prepare(
    `INSERT INTO audit_events
      (id, actor_user_id, actor_label, actor_email, action, category, source, outcome,
       target_type, target_id, before_state, after_state, metadata, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, "user-1", "Teacher", "teacher@example.invalid", "T6_TEST", "APPLICATION", "APPLICATION", "SUCCESS", "review", "REV-r-e1-final", "{}", "{}", "{}", id, "2026-09-01T00:00:00.000Z");
}

async function seededRepository(failAfter = null, stats = null) {
  const database = new DatabaseSync(":memory:");
  await applyMigrations(database);
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  const repository = new D1EduTrackRepository(d1(database), FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  return { database, repository: new D1EduTrackRepository(d1(database, failAfter, stats), FULL_ACCESS_SCOPE) };
}

function mutationFrom(before, after, expectedRevisions) {
  const review = after.reviews.find((item) => item.id === "REV-r-e1-final");
  const session = review?.sessionId ? after.assessmentSessions.find((item) => item.id === review.sessionId) : null;
  const changedReports = after.reportVersions.filter((item) => before.reportVersions.find((candidate) => candidate.id === item.id)?.status !== item.status || !before.reportVersions.some((candidate) => candidate.id === item.id));
  const report = changedReports.find((item) => item.reviewId === review?.id && item.status === "current") ?? null;
  const supersededReport = changedReports.find((item) => item.status === "superseded") ?? null;
  const enrolment = after.enrolments.find((item) => item.id === review?.enrolmentId && JSON.stringify(item) !== JSON.stringify(before.enrolments.find((candidate) => candidate.id === item.id))) ?? null;
  const activityRecords = after.activityRecords.filter((item) => !before.activityRecords.some((candidate) => candidate.id === item.id));
  return { review, assessmentSession: session, report, supersededReport, enrolment, activityRecords, expectedRevisions };
}

function overwritePayloadStatus(database, table, id, status) {
  const row = database.prepare(`SELECT payload FROM ${table} WHERE id = ?`).get(id);
  const payload = JSON.parse(row.payload);
  payload.status = status;
  database.prepare(`UPDATE ${table} SET status = ?, payload = ? WHERE id = ?`).run(status, JSON.stringify(payload), id);
}

test("migrated SQLite enforces one final review and preserves review/report provenance", async () => {
  const { database, repository } = await seededRepository();
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_reviews WHERE kind = 'final_review' AND enrolment_id = ?").get("ENR-r-1").count, 1);
  const bundle = await repository.getReviewBundle("REV-r-e1-final");
  assert.equal(bundle.review.curriculumVersionId, "CV-fdp-b-v2");
  assert.equal(bundle.report, null);
  assert.match(database.prepare("EXPLAIN QUERY PLAN SELECT id FROM tuition360_reviews WHERE enrolment_id = ? AND status = ?").all("ENR-r-1", "due")[0].detail, /reviews_enrolment_status_idx/);
});

test("migrated SQLite commits review, report, enrolment, revision, activity, and audit together", async () => {
  const { database, repository } = await seededRepository();
  const beforeStart = await repository.load();
  const local = new EduTrackRepository(new MemoryStorageAdapter(beforeStart));
  const service = new EduTrackService(local, "STF-tan");
  service.startReview("REV-r-e1-final", beforeStart.reviews.find((item) => item.id === "REV-r-e1-final")?.revision ?? 1);
  const afterStart = local.getSnapshot();
  const startRevisions = new Map([["reviews", 1]]);
  const start = await repository.persistReviewMutation(mutationFrom(beforeStart, afterStart, startRevisions), [auditStatement(d1(database), "audit-start")]);
  assert.equal(start.get("reviews"), 2);

  const beforeComplete = await repository.load();
  const completeLocal = new EduTrackRepository(new MemoryStorageAdapter(beforeComplete));
  const completeService = new EduTrackService(completeLocal, "STF-tan");
  const draft = completeLocal.reviewById("REV-r-e1-final");
  completeService.completeReview("REV-r-e1-final", ["80", "82", "78", "84"], "Final observations", { outcome: "completed", recommendation: "Continue to the next curriculum.", expectedRevision: draft.revision });
  const afterComplete = completeLocal.getSnapshot();
  const complete = mutationFrom(beforeComplete, afterComplete, new Map([["reviews", 2], ["reports", 1], ["enrolments", 1]]));
  await assert.rejects(repository.persistReviewMutation({ ...complete, enrolment: null }, [auditStatement(d1(database), "audit-missing-completion")]), (error) => error?.reason === "review_enrolment_completion_missing");
  assert.equal(database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get("ENR-r-1").status, "in_progress");
  const next = await repository.persistReviewMutation(complete, [auditStatement(d1(database), "audit-complete"), auditStatement(d1(database), "audit-report")]);
  assert.deepEqual(Object.fromEntries(next), { reviews: 3, reports: 2, enrolments: 2 });
  assert.equal(database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get("ENR-r-1").status, "completed");
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_report_versions WHERE review_id = ? AND status = 'current'").get("REV-r-e1-final").count, 1);
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events").get().count, 3);
});

test("migrated SQLite rolls back every T6 authoritative mutation on failure", async () => {
  const { database, repository } = await seededRepository(4);
  const before = await repository.load();
  const local = new EduTrackRepository(new MemoryStorageAdapter(before));
  const service = new EduTrackService(local, "STF-tan");
  service.startReview("REV-r-e1-final", before.reviews.find((item) => item.id === "REV-r-e1-final")?.revision ?? 1);
  const afterStart = local.getSnapshot();
  const start = mutationFrom(before, afterStart, new Map([["reviews", 1]]));
  await assert.rejects(repository.persistReviewMutation(start, [auditStatement(d1(database), "audit-failing-start")]), /injected T6 persistence failure/);
  assert.equal(database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get("REV-r-e1-final").status, "due");
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_assessment_sessions WHERE enrolment_id = ?").get("ENR-r-1").count, 0);
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events").get().count, 0);
  assert.equal((await repository.readResource("reviews")).revision, 1);
});

test("migrated SQLite reports a resource conflict when the review CAS loses a race", async () => {
  const { database, repository: seeded } = await seededRepository();
  const before = await seeded.load();
  const local = new EduTrackRepository(new MemoryStorageAdapter(before));
  const service = new EduTrackService(local, "STF-tan");
  service.startReview("REV-r-e1-final", before.reviews.find((item) => item.id === "REV-r-e1-final")?.revision ?? 1);
  const mutation = mutationFrom(before, local.getSnapshot(), new Map([["reviews", 1]]));
  const repository = new D1EduTrackRepository(d1ReviewRace(database), FULL_ACCESS_SCOPE);
  const result = await repository.persistReviewMutation(mutation, [auditStatement(d1(database), "audit-race")]);
  assert.equal(result, null);
  assert.equal(database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get("REV-r-e1-final").status, "due");
});

async function completionFixture(failAfter = null, stats = null) {
  const { database, repository } = await seededRepository(failAfter, stats);
  const setupRepository = new D1EduTrackRepository(d1(database), FULL_ACCESS_SCOPE);
  const beforeStart = await setupRepository.load();
  const startLocal = new EduTrackRepository(new MemoryStorageAdapter(beforeStart));
  const startService = new EduTrackService(startLocal, "STF-tan");
  startService.startReview("REV-r-e1-final", beforeStart.reviews.find((item) => item.id === "REV-r-e1-final")?.revision ?? 1);
  await setupRepository.persistReviewMutation(
    mutationFrom(beforeStart, startLocal.getSnapshot(), new Map([["reviews", 1]])),
    [auditStatement(d1(database), `audit-start-${failAfter ?? "probe"}`)],
  );
  const beforeComplete = await setupRepository.load();
  const completeLocal = new EduTrackRepository(new MemoryStorageAdapter(beforeComplete));
  const completeService = new EduTrackService(completeLocal, "STF-tan");
  const draft = completeLocal.reviewById("REV-r-e1-final");
  assert.ok(draft);
  completeService.completeReview("REV-r-e1-final", ["80", "82", "78", "84"], "Final observations", { outcome: "completed", recommendation: "Continue", expectedRevision: draft.revision });
  return {
    database,
    repository,
    auditCount: database.prepare("SELECT count(*) AS count FROM audit_events").get().count,
    activityCount: database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count,
    mutation: mutationFrom(beforeComplete, completeLocal.getSnapshot(), new Map([["reviews", 2], ["reports", 1], ["enrolments", 1]])),
  };
}

test("migrated SQLite rolls back completion after every authoritative statement", async () => {
  const probeStats = {};
  const probe = await completionFixture(null, probeStats);
  await probe.repository.persistReviewMutation(probe.mutation, [auditStatement(d1(probe.database), "audit-probe-complete"), auditStatement(d1(probe.database), "audit-probe-report")]);
  assert.ok(probeStats.lastBatchLength > 0);

  for (let failAfter = 1; failAfter <= probeStats.lastBatchLength; failAfter += 1) {
    const stats = {};
    const fixture = await completionFixture(failAfter, stats);
    await assert.rejects(
      fixture.repository.persistReviewMutation(fixture.mutation, [auditStatement(d1(fixture.database), `audit-failure-${failAfter}`), auditStatement(d1(fixture.database), `audit-report-${failAfter}`)]),
      /injected T6 persistence failure/,
    );
    assert.equal(fixture.database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get("REV-r-e1-final").status, "in_progress");
    assert.equal(fixture.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get("ENR-r-1").status, "in_progress");
    assert.equal(fixture.database.prepare("SELECT count(*) AS count FROM tuition360_report_versions WHERE review_id = ? AND status = 'current'").get("REV-r-e1-final").count, 0);
    assert.equal(fixture.database.prepare("SELECT count(*) AS count FROM audit_events").get().count, fixture.auditCount);
    assert.equal(fixture.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count, fixture.activityCount);
    assert.equal(stats.lastBatchLength, probeStats.lastBatchLength);
  }
});

test("migrated SQLite rejects cross-bound report provenance", async () => {
  const mutations = [
    ["reviewId", "REV-j-e1-final"],
    ["studentId", "STU-0001"],
    ["enrolmentId", "ENR-j-1"],
    ["curriculumVersionId", "CV-fcp-a-v3"],
  ];
  for (const [field, value] of mutations) {
    const fixture = await completionFixture();
    assert.ok(fixture.mutation.report);
    const report = { ...fixture.mutation.report, [field]: value };
    await assert.rejects(
      fixture.repository.persistReviewMutation({ ...fixture.mutation, report }, [auditStatement(d1(fixture.database), `audit-provenance-${field}`)]),
      (error) => error?.reason === "report_ownership",
    );
    assert.equal(fixture.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get("ENR-r-1").status, "in_progress");
    assert.equal(fixture.database.prepare("SELECT count(*) AS count FROM tuition360_report_versions WHERE review_id = ?").get("REV-r-e1-final").count, 0);
  }
});

test("migrated SQLite requires the completed review to point at its exact report", async () => {
  for (const reportVersionId of [null, "RPV-other"]) {
    const fixture = await completionFixture();
    const review = { ...fixture.mutation.review, reportVersionId };
    await assert.rejects(
      fixture.repository.persistReviewMutation({ ...fixture.mutation, review }, [auditStatement(d1(fixture.database), `audit-review-pointer-${reportVersionId ?? "null"}`)]),
      (error) => error?.reason === "review_report_scope",
    );
    assert.equal(fixture.database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get("REV-r-e1-final").status, "in_progress");
    assert.equal(fixture.database.prepare("SELECT count(*) AS count FROM tuition360_report_versions WHERE review_id = ?").get("REV-r-e1-final").count, 0);
  }
});

test("migrated SQLite refuses to overwrite a finalized historical report version", async () => {
  const { database, repository } = await seededRepository();
  const reports = await repository.readResource("reports");
  const current = reports.payload.reportVersions.find((report) => report.id === "RPV-j-comp-v1");
  assert.ok(current);
  const altered = {
    ...reports,
    payload: {
      ...reports.payload,
      reportVersions: reports.payload.reportVersions.map((report) => report.id === current.id ? { ...report, teacherSummary: "Attempted historical overwrite" } : report),
    },
  };
  await assert.rejects(repository.replaceResource(altered, reports.revision), (error) => error?.reason === "report_snapshot_changed");
  assert.equal(database.prepare("SELECT json_extract(payload, '$.teacherSummary') AS summary FROM tuition360_report_versions WHERE id = ?").get(current.id).summary, current.teacherSummary);
});

test("migrated SQLite enforces review and enrolment lifecycle at completion boundary", async () => {
  const dueFixture = await completionFixture();
  overwritePayloadStatus(dueFixture.database, "tuition360_reviews", "REV-r-e1-final", "due");
  await assert.rejects(
    dueFixture.repository.persistReviewMutation(dueFixture.mutation, [auditStatement(d1(dueFixture.database), "audit-due-completion")]),
    (error) => error?.reason === "review_completion_requires_in_progress",
  );

  const enrolmentFixture = await completionFixture();
  overwritePayloadStatus(enrolmentFixture.database, "tuition360_enrolments", "ENR-r-1", "enrolled");
  await assert.rejects(
    enrolmentFixture.repository.persistReviewMutation(enrolmentFixture.mutation, [auditStatement(d1(enrolmentFixture.database), "audit-wrong-enrolment-state")]),
    (error) => error?.reason === "review_enrolment_not_in_progress",
  );
});
