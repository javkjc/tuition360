import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { buildJourneyTimeline, buildStudentRows } from "../app/data/selectors.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { getStudentProgress } from "../app/data/progress.ts";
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
  "0009_t7_next_curriculum.sql",
];

async function applyMigrations(database, files = migrationFiles) {
  for (const filename of files) {
    const sql = await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
    database.exec(sql);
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
          if (failAfter !== null && index + 1 === failAfter) throw new Error("injected T7 persistence failure");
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

function auditStatement(database, id) {
  return d1(database).prepare(
    `INSERT INTO audit_events
      (id, actor_user_id, actor_label, actor_email, action, category, source, outcome,
       target_type, target_id, before_state, after_state, metadata, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, "user-1", "Teacher", "teacher@example.invalid", "NEXT_CURRICULUM_ENROLMENT_CREATED", "APPLICATION", "APPLICATION", "SUCCESS", "enrolment", "ENR-t7", "{}", "{}", "{}", id, "2026-09-01T00:00:00.000Z");
}

function serviceFixture() {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  return { seed, repository, service: new EduTrackService(repository, "STF-tan") };
}

function nextInput(curriculumVersionId = "CV-acp-c-v1") {
  return { curriculumId: "CUR-acp-c", curriculumVersionId };
}

test("T7 creates one exact next enrolment and preserves the completed journey", async () => {
  const seed = buildSeedDatabase();
  const isolated = {
    ...seed,
    enrolments: seed.enrolments.filter((item) => item.id !== "ENR-j-2" && item.id !== "ENR-j-3"),
  };
  const repository = new EduTrackRepository(new MemoryStorageAdapter(isolated));
  const service = new EduTrackService(repository, "STF-tan");
  const before = structuredClone(repository.getSnapshot());
  const next = await service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", nextInput());
  assert.equal(next.status, "enrolled");
  assert.equal(next.studentId, "STU-0001");
  assert.equal(next.curriculumVersionId, "CV-acp-c-v1");
  assert.equal(next.previousEnrolmentId, "ENR-j-1");
  assert.equal(next.sourceReviewId, "REV-j-e1-final");
  assert.equal(next.sourceScreeningId, null);
  assert.deepEqual(repository.getSnapshot().enrolments.find((item) => item.id === "ENR-j-1"), before.enrolments.find((item) => item.id === "ENR-j-1"));
  assert.deepEqual(repository.getSnapshot().lessonSessions.filter((item) => item.enrolmentId === "ENR-j-1"), before.lessonSessions.filter((item) => item.enrolmentId === "ENR-j-1"));
  assert.deepEqual(repository.getSnapshot().takeHomeNotes.filter((item) => item.enrolmentId === "ENR-j-1"), before.takeHomeNotes.filter((item) => item.enrolmentId === "ENR-j-1"));
  assert.deepEqual(repository.getSnapshot().reviews.filter((item) => item.enrolmentId === "ENR-j-1"), before.reviews.filter((item) => item.enrolmentId === "ENR-j-1"));
  assert.deepEqual(repository.getSnapshot().reportVersions.filter((item) => item.enrolmentId === "ENR-j-1"), before.reportVersions.filter((item) => item.enrolmentId === "ENR-j-1"));
  assert.equal(repository.getSnapshot().lessonSessions.some((item) => item.enrolmentId === next.id), false);
  assert.equal(repository.getSnapshot().takeHomeNotes.some((item) => item.enrolmentId === next.id), false);

  const repeatedActivityCount = repository.getSnapshot().activityRecords.length;
  const repeated = await service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", nextInput());
  assert.equal(repeated.id, next.id);
  assert.equal(repository.getSnapshot().enrolments.filter((item) => item.previousEnrolmentId === "ENR-j-1").length, 1);
  assert.equal(repository.getSnapshot().activityRecords.length, repeatedActivityCount);
  const progress = getStudentProgress(repository.getSnapshot(), "STU-0001");
  assert.equal(progress.currentEnrolment?.enrolment.id, next.id);
  assert.equal(progress.historicalEnrolments.some((item) => item.enrolment.id === "ENR-j-1"), true);

  await service.startEnrolment(next.id);
  const started = repository.getSnapshot();
  assert.equal(started.enrolments.find((item) => item.id === next.id)?.status, "in_progress");
  assert.equal(started.lessonSessions.filter((item) => item.enrolmentId === next.id).length, 16);
  assert.equal(started.lessonSessions.some((item) => item.enrolmentId === "ENR-j-1"), true);
});

test("T5 progress keeps an enrolled next curriculum current across shared selectors", async () => {
  const seed = buildSeedDatabase();
  const isolated = {
    ...seed,
    enrolments: seed.enrolments.filter((item) => item.id !== "ENR-j-2" && item.id !== "ENR-j-3"),
  };
  const repository = new EduTrackRepository(new MemoryStorageAdapter(isolated));
  const service = new EduTrackService(repository, "STF-tan");
  const next = await service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", nextInput());
  const progress = getStudentProgress(repository.getSnapshot(), "STU-0001");
  const row = buildStudentRows(repository.getSnapshot()).find((item) => item.student.id === "STU-0001");
  const timeline = buildJourneyTimeline(repository.getSnapshot(), "STU-0001");
  assert.equal(progress.currentEnrolment?.enrolment.id, next.id);
  assert.deepEqual(progress.historicalEnrolments.map((item) => item.enrolment.id), ["ENR-j-1"]);
  assert.equal(row?.stageLabel, "Enrolled · ready to start");
  assert.equal(row?.stageTone, "blue");
  assert.equal(row?.statusBucket, "Active");
  assert.equal(timeline.find((item) => item.key === next.id)?.status, "current");
  assert.equal(timeline.find((item) => item.key === next.id)?.detail, "Enrolled · ready to start");
});

test("T7 rejects incomplete, cancelled, cross-student, and wrong-version sources", async () => {
  const { service, repository } = serviceFixture();
  assert.throws(() => service.createNextEnrolment("ENR-j-2", "REV-j-e2-mid", nextInput()), /completed enrolment/);
  assert.throws(() => service.createNextEnrolment("ENR-j-1", "REV-j-e1-mid", nextInput()), /exact completed final review/);
  assert.throws(() => service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", { ...nextInput(), studentId: "STU-0002" }), /student does not match/);
  assert.throws(() => service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", { ...nextInput(), curriculumId: "CUR-fdp-b" }), /does not belong/);
  assert.throws(() => service.createNextEnrolment("ENR-j-1", "REV-k-e1-final", nextInput()), /exact completed final review/);
  assert.throws(() => service.createNextEnrolment("ENR-k-1", "REV-j-e1-final", nextInput()), /exact completed final review/);
  repository.mutate((database) => ({ ...database, enrolments: database.enrolments.map((item) => item.id === "ENR-j-1" ? { ...item, status: "cancelled", completedAt: null } : item) }));
  assert.throws(() => service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", nextInput()), /completed enrolment/);
});

// M3 mutation-testing gap fix: a mutant that weakened the report-provenance
// guard in createNextEnrolment() to a bare `!report` existence check (i.e.
// dropped every field comparison — type/status/reviewId/sessionId/studentId/
// enrolmentId/curriculumVersionId — while leaving the earlier review-match
// checks intact) survived the full T7 suite. review.reportVersionId always
// resolves to *some* report object, so the bare existence check alone can
// never distinguish a correctly-linked report from an incorrectly-linked
// one — only the field comparisons do that. This proves the field
// comparisons themselves were untested: no existing fixture ever pointed a
// matched, completed final review at a report whose own fields disagree
// with it. This test closes that gap directly.
test("T7 rejects a next-curriculum request whose matched review points at a report with mismatched provenance", () => {
  const { service, repository } = serviceFixture();
  // REV-j-e1-final passes every review-side check (enrolment/student/
  // curriculum-version/kind/status all match ENR-j-1) and its
  // reportVersionId still resolves to a real, "current" report — but that
  // report's own studentId no longer agrees with the enrolment it's
  // supposedly finalizing for. A bare `!report` check would not catch this;
  // only the field-by-field provenance guard does.
  repository.mutate((database) => ({
    ...database,
    reportVersions: database.reportVersions.map((item) => item.id === "RPV-j-comp-v1" ? { ...item, studentId: "STU-0002" } : item),
  }));
  assert.throws(() => service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", nextInput()), /exact finalized curriculum report/);
});

async function seededRepository(failAfter = null, stats = null, files = migrationFiles) {
  const database = new DatabaseSync(":memory:");
  await applyMigrations(database, files);
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  const setup = new D1EduTrackRepository(d1(database), FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await setup.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  return { database, repository: new D1EduTrackRepository(d1(database, failAfter, stats), FULL_ACCESS_SCOPE) };
}

async function nextMutation(repository) {
  const before = await repository.load();
  const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
  const next = await new EduTrackService(localRepository, "STF-tan").createNextEnrolment("ENR-j-1", "REV-j-e1-final", nextInput());
  const after = localRepository.getSnapshot();
  return {
    enrolment: after.enrolments.find((item) => item.id === next.id),
    reviews: after.reviews.filter((item) => !before.reviews.some((candidate) => candidate.id === item.id)),
    activityRecords: after.activityRecords.filter((item) => !before.activityRecords.some((candidate) => candidate.id === item.id)),
    expectedRevisions: new Map([
      ["enrolments", (await repository.readResource("enrolments")).revision],
      ["reviews", (await repository.readResource("reviews")).revision],
    ]),
  };
}

function insertRawChild(database, source, overrides = {}) {
  const child = { ...source.enrolment, ...overrides };
  database.prepare(
    `INSERT INTO tuition360_enrolments
      (id, school_id, student_id, curriculum_version_id, teacher_id, status, payload, updated_at,
       previous_enrolment_id, source_review_id)
     SELECT ?, school_id, ?, ?, ?, ?, ?, ?, ?, ?
     FROM tuition360_enrolments
     WHERE id = 'ENR-j-1'`,
  ).run(
    child.id,
    child.studentId,
    child.curriculumVersionId,
    child.teacherId,
    child.status,
    JSON.stringify(child),
    child.updatedAt,
    child.previousEnrolmentId,
    child.sourceReviewId,
  );
}

test("T7 migrated SQLite persists provenance and rolls back every completion statement", async () => {
  const probeStats = {};
  const probe = await seededRepository(null, probeStats);
  const mutation = await nextMutation(probe.repository);
  assert.ok(mutation.enrolment);
  await probe.repository.persistNextEnrolment(mutation, [auditStatement(probe.database, "audit-probe")]);
  assert.ok(probeStats.lastBatchLength > 0);
  assert.equal(probe.database.prepare("SELECT previous_enrolment_id, source_review_id FROM tuition360_enrolments WHERE id = ?").get(mutation.enrolment.id).source_review_id, "REV-j-e1-final");
  assert.equal(probe.database.prepare("SELECT count(*) AS count FROM tuition360_enrolments WHERE previous_enrolment_id = ?").get("ENR-j-1").count, 1);

  for (let failAfter = 1; failAfter <= probeStats.lastBatchLength; failAfter += 1) {
    const fixture = await seededRepository(failAfter);
    const failingMutation = await nextMutation(fixture.repository);
    const beforeActivity = fixture.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count;
    await assert.rejects(fixture.repository.persistNextEnrolment(failingMutation, [auditStatement(fixture.database, `audit-failure-${failAfter}`)]), /injected T7 persistence failure/);
    assert.equal(fixture.database.prepare("SELECT count(*) AS count FROM tuition360_enrolments WHERE previous_enrolment_id = ?").get("ENR-j-1").count, 0);
    assert.equal(fixture.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get("ENR-j-1").status, "completed");
    assert.equal(fixture.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count, beforeActivity);
    assert.equal(fixture.database.prepare("SELECT count(*) AS count FROM audit_events").get().count, 0);
  }
});

test("T7 persisted next enrolment reloads through the Lesson command snapshot", async () => {
  const { repository, database } = await seededRepository();
  const mutation = await nextMutation(repository);
  assert.ok(mutation.enrolment);
  await repository.persistNextEnrolment(mutation, [auditStatement(database, "audit-lesson-reload")]);

  const snapshot = await repository.loadLessonCommandSnapshot(mutation.enrolment.id);
  assert.equal(snapshot.enrolments[0]?.id, mutation.enrolment.id);
  assert.equal(snapshot.activityRecords.some((record) => record.type === "next_curriculum_enrolment_created"), true);
  const localRepository = new EduTrackRepository(new MemoryStorageAdapter(snapshot));
  await new EduTrackService(localRepository, "STF-tan").startEnrolment(mutation.enrolment.id);
  assert.equal(localRepository.getSnapshot().enrolments.find((item) => item.id === mutation.enrolment.id)?.status, "in_progress");
  assert.equal(localRepository.getSnapshot().lessonSessions.filter((item) => item.enrolmentId === mutation.enrolment.id).length, 16);
});

test("T7 D1 activity parsing still fails safely for unknown activity types", async () => {
  const { repository, database } = await seededRepository();
  const mutation = await nextMutation(repository);
  assert.ok(mutation.enrolment);
  await repository.persistNextEnrolment(mutation, [auditStatement(database, "audit-invalid-activity")]);
  database.prepare("UPDATE tuition360_activity_records SET payload = json_set(payload, '$.type', 'unknown_activity') WHERE entity_id = ?").run(mutation.enrolment.id);
  await assert.rejects(repository.loadLessonCommandSnapshot(mutation.enrolment.id), (error) => {
    assert.equal(error.name, "D1PayloadIntegrityError");
    assert.equal(error.message, "Tuition360 persisted payload is invalid");
    return true;
  });
});

test("T7 migration enforces one immutable child and exact source provenance", async () => {
  const { database, repository } = await seededRepository();
  const mutation = await nextMutation(repository);
  await repository.persistNextEnrolment(mutation, [auditStatement(database, "audit-valid")]);
  assert.throws(() => database.prepare("UPDATE tuition360_enrolments SET source_review_id = ? WHERE id = ?").run("REV-j-e1-mid", mutation.enrolment.id), /provenance is immutable/);
  assert.throws(() => database.prepare("INSERT INTO tuition360_enrolments (id, student_id, curriculum_version_id, teacher_id, status, payload, updated_at, previous_enrolment_id, source_review_id) SELECT ?, student_id, curriculum_version_id, teacher_id, 'enrolled', payload, updated_at, previous_enrolment_id, source_review_id FROM tuition360_enrolments WHERE id = ?").run("ENR-duplicate", mutation.enrolment.id), /UNIQUE/);
  assert.throws(() => database.prepare("DELETE FROM tuition360_enrolments WHERE id = ?").run("ENR-j-1"), /FOREIGN KEY constraint failed/);
  assert.throws(() => database.prepare("DELETE FROM tuition360_reviews WHERE id = ?").run("REV-j-e1-final"), /FOREIGN KEY constraint failed/);
  const provenanceForeignKeys = database.prepare("PRAGMA foreign_key_list(tuition360_enrolments)").all();
  assert.equal(provenanceForeignKeys.some((row) => row.table === "tuition360_enrolments" && row.from === "previous_enrolment_id"), true);
  assert.equal(provenanceForeignKeys.some((row) => row.table === "tuition360_reviews" && row.from === "source_review_id"), true);
});

test("T7 migration blocks invalid provenance and protects historical sources", async () => {
  const draftFixture = await seededRepository();
  const draftMutation = await nextMutation(draftFixture.repository);
  assert.ok(draftMutation.enrolment);
  draftFixture.database.prepare("UPDATE tuition360_curriculum_versions SET status = 'draft', payload = json_set(payload, '$.status', 'draft') WHERE id = ?").run("CV-acp-c-v1");
  assert.throws(() => insertRawChild(draftFixture.database, draftMutation), /published target/);

  const fixture = await seededRepository();
  const mutation = await nextMutation(fixture.repository);
  assert.ok(mutation.enrolment);
  await fixture.repository.persistNextEnrolment(mutation, [auditStatement(fixture.database, "audit-guards")]);

  assert.throws(() => insertRawChild(fixture.database, mutation, { id: "ENR-wrong-student", studentId: "STU-0002" }), /exact completed source provenance/);
  assert.throws(() => insertRawChild(fixture.database, mutation, { id: "ENR-wrong-review", sourceReviewId: "REV-k-e1-final" }), /exact completed source provenance/);
  assert.throws(() => insertRawChild(fixture.database, mutation, { id: "ENR-self", previousEnrolmentId: "ENR-self" }), /exact completed source provenance/);

  assert.throws(() => fixture.database.prepare("UPDATE tuition360_enrolments SET status = 'in_progress' WHERE id = ?").run("ENR-j-1"), /source enrolment provenance is immutable/);
  assert.throws(() => fixture.database.prepare("UPDATE tuition360_enrolments SET curriculum_version_id = ? WHERE id = ?").run("CV-acp-c-v1", "ENR-j-1"), /source enrolment provenance is immutable/);
  assert.throws(() => fixture.database.prepare("UPDATE tuition360_enrolments SET payload = json_set(payload, '$.completedAt', NULL) WHERE id = ?").run("ENR-j-1"), /source enrolment provenance is immutable/);
  assert.throws(() => fixture.database.prepare("UPDATE tuition360_reviews SET status = 'in_progress' WHERE id = ?").run("REV-j-e1-final"), /source review provenance is immutable/);
  assert.throws(() => fixture.database.prepare("UPDATE tuition360_reviews SET report_version_id = NULL WHERE id = ?").run("REV-j-e1-final"), /source review provenance is immutable/);
  assert.throws(() => fixture.database.prepare("DELETE FROM tuition360_report_versions WHERE id = ?").run("RPV-j-comp-v1"), /source report is referenced/);
  assert.throws(() => fixture.database.prepare("UPDATE tuition360_report_versions SET payload = json_set(payload, '$.teacherSummary', 'changed') WHERE id = ?").run("RPV-j-comp-v1"), /source report is immutable/);
  assert.throws(() => fixture.database.prepare("UPDATE tuition360_curriculum_versions SET status = 'archived' WHERE id = ?").run("CV-acp-c-v1"), /target curriculum version is immutable/);
});

test("T7 migration upgrades a valid pre-0009 database", async () => {
  const fixture = await seededRepository(null, null, migrationFiles.slice(0, -1));
  const migration = await readFile(new URL("../migrations/0009_t7_next_curriculum.sql", import.meta.url), "utf8");
  fixture.database.exec(migration);
  const columns = fixture.database.prepare("SELECT name FROM pragma_table_info('tuition360_enrolments') WHERE name IN ('previous_enrolment_id', 'source_review_id') ORDER BY name").all();
  assert.deepEqual(columns.map((row) => row.name), ["previous_enrolment_id", "source_review_id"]);
  assert.deepEqual(fixture.database.prepare("PRAGMA foreign_key_check").all(), []);
});

test("T7 completes a ready journey and starts the next pinned curriculum without rewriting history", async () => {
  const { repository, service } = serviceFixture();
  await service.addTakeHomeNote("ENR-r-1-LES-12", { note: "Review the final lesson vocabulary." });
  const beforeCompletion = structuredClone(repository.getSnapshot());
  service.startReview("REV-r-e1-final", 1);
  const reviewInProgress = repository.reviewById("REV-r-e1-final");
  assert.equal(reviewInProgress.status, "in_progress");
  service.completeReview("REV-r-e1-final", ["80", "82", "78", "84"], "Final journey observations", { outcome: "completed", recommendation: "Continue to the advanced communication programme.", expectedRevision: reviewInProgress.revision });
  const completed = repository.getSnapshot();
  assert.equal(completed.enrolments.find((item) => item.id === "ENR-r-1").status, "completed");
  assert.equal(completed.reviews.find((item) => item.id === "REV-r-e1-final").status, "completed");
  const report = completed.reportVersions.find((item) => item.reviewId === "REV-r-e1-final" && item.status === "current");
  assert.ok(report);
  const next = await service.createNextEnrolment("ENR-r-1", "REV-r-e1-final", { curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1" });
  assert.equal(next.previousEnrolmentId, "ENR-r-1");
  assert.equal(next.sourceReviewId, "REV-r-e1-final");
  assert.equal(next.curriculumVersionId, "CV-acp-c-v1");
  assert.deepEqual(repository.getSnapshot().enrolments.find((item) => item.id === "ENR-r-1").completedAt, completed.enrolments.find((item) => item.id === "ENR-r-1").completedAt);
  assert.deepEqual(repository.getSnapshot().lessonSessions.filter((item) => item.enrolmentId === "ENR-r-1"), completed.lessonSessions.filter((item) => item.enrolmentId === "ENR-r-1"));
  assert.deepEqual(repository.getSnapshot().takeHomeNotes.filter((item) => item.enrolmentId === "ENR-r-1"), completed.takeHomeNotes.filter((item) => item.enrolmentId === "ENR-r-1"));
  assert.deepEqual(repository.getSnapshot().reportVersions.find((item) => item.id === report.id), report);
  await service.startEnrolment(next.id);
  assert.equal(repository.getSnapshot().enrolments.find((item) => item.id === next.id).status, "in_progress");
  assert.equal(repository.getSnapshot().lessonSessions.filter((item) => item.enrolmentId === next.id).length, 16);
  assert.equal(beforeCompletion.enrolments.find((item) => item.id === "ENR-r-1").status, "in_progress");
});

test("T7 full journey loops from screening through review into the next lesson delivery", async () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  const screeningId = service.startScreening("STU-0003", "STF-tan", "SES-t7-full-screening");
  service.completeScreening(screeningId, ["80", "80", "80", "80"], "Initial screening baseline");
  const recommendation = repository.getSnapshot().enrolments.find((item) => item.studentId === "STU-0003" && item.status === "recommended");
  assert.ok(recommendation);
  service.recordRecommendationDecision(screeningId, "accepted");
  await service.startEnrolment(recommendation.id);

  const initialLessons = repository.getSnapshot().lessonSessions
    .filter((item) => item.enrolmentId === recommendation.id)
    .sort((left, right) => left.lessonOrder - right.lessonOrder);
  await service.addTakeHomeNote(initialLessons[0].id, { note: "Practise the lesson vocabulary at home." });
  for (const lesson of initialLessons) {
    await service.completeLesson(lesson.id, {
      activitiesConducted: ["Guided practice"],
      teacherObservations: `Lesson ${lesson.lessonOrder} completed in the full journey.`,
      resultSummary: "Completed",
    });
  }
  assert.equal(repository.getSnapshot().enrolments.find((item) => item.id === recommendation.id).status, "in_progress");
  assert.equal(repository.getSnapshot().enrolments.find((item) => item.id === recommendation.id).completedAt, null);

  const reviewTemplate = repository.getSnapshot().reviews.find((item) => item.kind === "final_review");
  assert.ok(reviewTemplate);
  const review = {
    ...reviewTemplate,
    id: "REV-t7-full-final",
    enrolmentId: recommendation.id,
    studentId: "STU-0003",
    curriculumVersionId: recommendation.curriculumVersionId,
    status: "due",
    sessionId: null,
    dueAfterLessonOrder: initialLessons.length,
    reportVersionId: null,
    revision: 1,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    completedAt: null,
    observations: "",
    outcome: null,
    recommendation: null,
  };
  repository.mutate((database) => ({ ...database, reviews: [...database.reviews, review] }));
  service.startReview(review.id, review.revision);
  const reviewInProgress = repository.reviewById(review.id);
  service.completeReview(review.id, ["80", "82", "78", "84"], "Final review observations", {
    outcome: "completed",
    recommendation: "Continue with the next communication programme.",
    expectedRevision: reviewInProgress.revision,
  });
  const beforeNext = structuredClone(repository.getSnapshot());
  const target = beforeNext.curriculumVersions.find((item) => item.status === "published" && item.id !== recommendation.curriculumVersionId);
  assert.ok(target);
  const targetDefinition = beforeNext.curriculumDefinitions.find((item) => item.id === target.definitionId);
  assert.ok(targetDefinition);
  const next = await service.createNextEnrolment(recommendation.id, review.id, { curriculumId: targetDefinition.id, curriculumVersionId: target.id });
  assert.equal(next.studentId, "STU-0003");
  assert.equal(next.curriculumVersionId, target.id);
  assert.equal(next.sourceScreeningId, null);
  assert.equal(repository.getSnapshot().enrolments.find((item) => item.id === recommendation.id).status, "completed");
  assert.deepEqual(repository.getSnapshot().lessonSessions.filter((item) => item.enrolmentId === recommendation.id), beforeNext.lessonSessions.filter((item) => item.enrolmentId === recommendation.id));
  assert.deepEqual(repository.getSnapshot().takeHomeNotes.filter((item) => item.enrolmentId === recommendation.id), beforeNext.takeHomeNotes.filter((item) => item.enrolmentId === recommendation.id));
  assert.deepEqual(repository.getSnapshot().reviews.find((item) => item.id === review.id), beforeNext.reviews.find((item) => item.id === review.id));
  await service.startEnrolment(next.id);
  const progress = getStudentProgress(repository.getSnapshot(), "STU-0003");
  assert.equal(progress.currentEnrolment?.enrolment.id, next.id);
  assert.equal(progress.historicalEnrolments.some((item) => item.enrolment.id === recommendation.id), true);
  assert.equal(repository.getSnapshot().lessonSessions.filter((item) => item.enrolmentId === next.id).length, target.lessonTemplateIds.length);
});
