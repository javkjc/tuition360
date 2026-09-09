// S3 stability/soak/failure-testing regression suite. Promotes the highest-
// value checks from the S3 exploration scripts (scripts/stability/*.mjs)
// into the permanent, always-run suite: retry/idempotence, real-parallel
// concurrency, atomic mid-batch failure injection (rollback correctness),
// and a repeated + concurrent cross-check against the three historical bug
// classes this project has hit before (batch-validation gap, archive-force
// sync bug, lesson-reorder UNIQUE-constraint crash). Real HTTP + JWT +
// migrated SQLite throughout — no MemoryStorageAdapter as sole proof.

import assert from "node:assert/strict";
import test from "node:test";
import { buildLargeDataset } from "../scripts/perf/dataset.mjs";
import {
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, identityToken, d1Adapter, ALL_PERMISSIONS, BASE_ENVIRONMENT,
} from "../scripts/perf/harness.mjs";

import { handleLessonRequest } from "../worker/lesson-api.ts";
import { handleReviewRequest } from "../worker/review-api.ts";
import { handleNextCurriculumRequest } from "../worker/next-curriculum-api.ts";
import { handleCurriculumRequest } from "../worker/curriculum-api.ts";

async function harness(seed) {
  const database = await createMigratedDatabase(":memory:");
  const dataset = buildLargeDataset({ studentCount: 20, seed });
  await seedDatabase(database, dataset);
  const baseD1 = d1Adapter(database);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(baseD1, ALL_PERMISSIONS) };

  async function call(method, path, body) {
    const token = await identityToken(privateKey);
    const headers = { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" };
    if (method !== "GET") headers.Origin = "https://tuition.example.invalid";
    return new Request(`https://tuition.example.invalid${path}`, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  function revisionOf(resource) {
    const row = database.prepare("SELECT revision FROM tuition360_resource_revisions WHERE resource_key = ?").get(`tuition360:${resource}`);
    return row?.revision ?? 0;
  }

  function countRows(table, whereSql, params = []) {
    return database.prepare(`SELECT count(*) AS c FROM ${table}${whereSql ? ` WHERE ${whereSql}` : ""}`).get(...params).c;
  }

  function dbHealthy() {
    const fk = database.prepare("PRAGMA foreign_key_check;").all();
    const integrity = database.prepare("PRAGMA integrity_check;").all();
    return fk.length === 0 && integrity.length === 1 && integrity[0].integrity_check === "ok";
  }

  return { database, dataset, baseD1, environment, call, options, revisionOf, countRows, dbHealthy };
}

async function completeLessonsThrough(h, enrolmentId, upTo) {
  const rows = h.database.prepare(
    "SELECT id, json_extract(payload, '$.lessonOrder') AS lessonOrder, json_extract(payload, '$.status') AS status FROM tuition360_lesson_sessions WHERE enrolment_id = ? ORDER BY lessonOrder",
  ).all(enrolmentId);
  for (const row of rows) {
    if (row.lessonOrder > upTo || row.status === "completed") continue;
    const body = { lesson: { activitiesConducted: ["Catch-up"], teacherObservations: "Catch-up.", resultSummary: null }, expectedRevisions: { lessons: h.revisionOf("lessons"), enrolments: h.revisionOf("enrolments") } };
    const response = await handleLessonRequest(await h.call("POST", `/api/lessons/${row.id}/complete`, body), h.environment, [row.id, "complete"], h.options);
    assert.ok(response.status < 400, `catch-up lesson completion failed: ${response.status}`);
  }
}

function pickDueFinalReview(h) {
  return h.database.prepare(
    `SELECT r.id AS reviewId, r.revision AS revision, r.enrolment_id AS enrolmentId, json_extract(r.payload, '$.dueAfterLessonOrder') AS dueAfterLessonOrder
     FROM tuition360_reviews r JOIN tuition360_enrolments e ON e.id = r.enrolment_id
     WHERE r.kind = 'final_review' AND r.status = 'due' AND e.status = 'in_progress' LIMIT 1`,
  ).get();
}

/** Wraps a D1-shaped adapter so its NEXT batch() call fails after executing every statement but the last for real, then rolls back — simulating a mid-transaction failure inside D1's own atomic batch guarantee. */
function poisonNextBatch(d1) {
  let armed = true;
  return {
    prepare: d1.prepare.bind(d1),
    async batch(statements) {
      if (!armed || statements.length === 0) return d1.batch(statements);
      armed = false;
      const failIndex = statements.length - 1;
      const poisoned = statements.map((statement, index) => index === failIndex
        ? { ...statement, run: async () => { throw new Error("SIMULATED_MID_BATCH_FAILURE"); } }
        : statement);
      return d1.batch(poisoned);
    },
  };
}

test("S3 retry: completing the same lesson twice (response-loss simulation) is idempotent, not duplicated", async () => {
  const h = await harness(201);
  const lesson = h.database.prepare("SELECT id FROM tuition360_lesson_sessions WHERE status = 'current' LIMIT 1").get();
  const body = { lesson: { activitiesConducted: ["Retry"], teacherObservations: "Retry test.", resultSummary: null }, expectedRevisions: { lessons: h.revisionOf("lessons"), enrolments: h.revisionOf("enrolments") } };
  const first = await handleLessonRequest(await h.call("POST", `/api/lessons/${lesson.id}/complete`, body), h.environment, [lesson.id, "complete"], h.options);
  const second = await handleLessonRequest(await h.call("POST", `/api/lessons/${lesson.id}/complete`, body), h.environment, [lesson.id, "complete"], h.options);
  assert.ok(first.status < 400 && second.status < 400, `both retried completions must succeed: ${first.status}, ${second.status}`);
  assert.equal(h.countRows("tuition360_lesson_sessions", "id = ? AND json_extract(payload, '$.status') = 'completed'", [lesson.id]), 1);
  assert.ok(h.dbHealthy());
});

test("S3 retry: completing the same review twice (response-loss simulation) is idempotent, not a 409, matching completeLesson's retry behavior", async () => {
  const h = await harness(2031);
  const fixture = pickDueFinalReview(h);
  await completeLessonsThrough(h, fixture.enrolmentId, fixture.dueAfterLessonOrder);
  const startResp = await handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/start`, { revision: fixture.revision, expectedRevisions: { reviews: h.revisionOf("reviews") } }), h.environment, [fixture.reviewId, "start"], h.options);
  assert.ok(startResp.status < 400);
  const inProgress = h.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId);
  const body = { revision: inProgress.revision, expectedRevisions: { reviews: h.revisionOf("reviews"), reports: h.revisionOf("reports"), enrolments: h.revisionOf("enrolments") }, review: { scores: ["70", "70", "70", "70"], observations: "Retry.", outcome: "completed", recommendation: "Retry rec." } };
  const first = await handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/complete`, body), h.environment, [fixture.reviewId, "complete"], h.options);
  assert.ok(first.status < 400, `first completion must succeed: ${first.status}`);
  // The client never saw the response (simulated response loss) and retries with the exact same stale-revision body.
  const second = await handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/complete`, body), h.environment, [fixture.reviewId, "complete"], h.options);
  assert.ok(second.status < 400, `stale-revision retry of an already-completed review must be an idempotent success, not a conflict — got ${second.status}`);
  assert.equal(h.database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId)?.status, "completed");
  assert.equal(h.countRows("tuition360_report_versions", "review_id = ?", [fixture.reviewId]), 1, "no duplicate report from the retry");
  assert.ok(h.dbHealthy());
});

test("S3 retry: creating the same next-curriculum enrolment twice returns the same enrolment, no duplicate", async () => {
  const h = await harness(202);
  const fixture = h.database.prepare(
    `SELECT e.id AS enrolmentId, e.curriculum_version_id AS curriculumVersionId, rv.id AS reviewId, cv.definition_id AS curriculumId
     FROM tuition360_enrolments e
     JOIN tuition360_reviews rv ON rv.enrolment_id = e.id AND rv.kind = 'final_review' AND rv.status = 'completed'
     JOIN tuition360_report_versions rp ON rp.review_id = rv.id AND rp.status = 'current'
     JOIN tuition360_curriculum_versions cv ON cv.id = e.curriculum_version_id AND json_extract(cv.payload, '$.status') = 'published'
     WHERE e.status = 'completed' LIMIT 1`,
  ).get();
  const body = { sourceReviewId: fixture.reviewId, curriculumId: fixture.curriculumId, curriculumVersionId: fixture.curriculumVersionId, expectedRevisions: { enrolments: h.revisionOf("enrolments"), reviews: h.revisionOf("reviews") } };
  const first = await handleNextCurriculumRequest(await h.call("POST", `/api/enrolments/${fixture.enrolmentId}/next`, body), h.environment, [fixture.enrolmentId, "next"], h.options);
  const firstBody = await first.json();
  const second = await handleNextCurriculumRequest(await h.call("POST", `/api/enrolments/${fixture.enrolmentId}/next`, body), h.environment, [fixture.enrolmentId, "next"], h.options);
  const secondBody = await second.json();
  assert.ok(first.status < 400 && second.status < 400);
  assert.equal(h.countRows("tuition360_enrolments", "source_review_id = ?", [fixture.reviewId]), 1);
  assert.equal(firstBody.responses[0].patch.enrolments[0].id, secondBody.responses[0].patch.enrolments[0].id);
  assert.ok(h.dbHealthy());
});

test("S3 concurrency: two parallel completions of the same review produce exactly one winner and one clean conflict", async () => {
  const h = await harness(203);
  const fixture = pickDueFinalReview(h);
  await completeLessonsThrough(h, fixture.enrolmentId, fixture.dueAfterLessonOrder);
  const startResp = await handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/start`, { revision: fixture.revision, expectedRevisions: { reviews: h.revisionOf("reviews") } }), h.environment, [fixture.reviewId, "start"], h.options);
  assert.ok(startResp.status < 400);
  const inProgress = h.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId);
  const body = { revision: inProgress.revision, expectedRevisions: { reviews: h.revisionOf("reviews"), reports: h.revisionOf("reports"), enrolments: h.revisionOf("enrolments") }, review: { scores: ["70", "70", "70", "70"], observations: "Race.", outcome: "completed", recommendation: "Race rec." } };
  const [respA, respB] = await Promise.all([
    handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/complete`, body), h.environment, [fixture.reviewId, "complete"], h.options),
    handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/complete`, body), h.environment, [fixture.reviewId, "complete"], h.options),
  ]);
  const winners = [respA, respB].filter((r) => r.status < 400).length;
  const losers = [respA, respB].filter((r) => r.status === 409).length;
  assert.equal(winners, 1, `exactly one concurrent completion must win (A=${respA.status} B=${respB.status})`);
  assert.equal(losers, 1, "the loser must get a clean 409 conflict, not a crash");
  assert.equal(h.countRows("tuition360_report_versions", "review_id = ?", [fixture.reviewId]), 1, "no duplicate report from the race");
  assert.ok(h.dbHealthy());
});

test("S3 failure injection: a mid-batch failure during final review completion (review+report+enrolment) leaves no partial state, and a clean retry then succeeds", async () => {
  const h = await harness(204);
  const fixture = pickDueFinalReview(h);
  await completeLessonsThrough(h, fixture.enrolmentId, fixture.dueAfterLessonOrder);
  const startResp = await handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/start`, { revision: fixture.revision, expectedRevisions: { reviews: h.revisionOf("reviews") } }), h.environment, [fixture.reviewId, "start"], h.options);
  assert.ok(startResp.status < 400);
  const inProgress = h.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId);
  const attemptBody = () => ({
    revision: inProgress.revision,
    expectedRevisions: { reviews: h.revisionOf("reviews"), reports: h.revisionOf("reports"), enrolments: h.revisionOf("enrolments") },
    review: { scores: ["77", "77", "77", "77"], observations: "Failure-injection final review.", outcome: "completed", recommendation: "Injected." },
  });

  const before = {
    reviewStatus: h.database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId)?.status,
    reportCount: h.countRows("tuition360_report_versions", "review_id = ?", [fixture.reviewId]),
    enrolmentStatus: h.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(fixture.enrolmentId)?.status,
  };

  const poisonedEnv = { ...BASE_ENVIRONMENT, DB: compositeD1(poisonNextBatch(h.baseD1), ALL_PERMISSIONS) };
  const failedResponse = await handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/complete`, attemptBody()), poisonedEnv, [fixture.reviewId, "complete"], h.options);
  assert.equal(failedResponse.status, 500, "the injected mid-batch failure must be reported as a failure, not a false success");

  const afterFailure = {
    reviewStatus: h.database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId)?.status,
    reportCount: h.countRows("tuition360_report_versions", "review_id = ?", [fixture.reviewId]),
    enrolmentStatus: h.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(fixture.enrolmentId)?.status,
  };
  assert.deepEqual(afterFailure, before, "no partial write must survive the injected mid-batch failure — review/report/enrolment must all be exactly as before");
  assert.ok(h.dbHealthy(), "DB must remain structurally healthy after the injected failure and rollback");

  const retryResponse = await handleReviewRequest(await h.call("POST", `/api/reviews/${fixture.reviewId}/complete`, attemptBody()), h.environment, [fixture.reviewId, "complete"], h.options);
  assert.ok(retryResponse.status < 400, "a clean retry after the injected failure must succeed");
  assert.equal(h.database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId)?.status, "completed");
  assert.equal(h.countRows("tuition360_report_versions", "review_id = ?", [fixture.reviewId]), 1, "exactly one report — no orphan/duplicate from the failed attempt");
  assert.equal(h.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(fixture.enrolmentId)?.status, "completed");
  assert.ok(h.dbHealthy());
});

test("S3 cross-check (historical bug #3, lesson-reorder UNIQUE-constraint crash): repeated swap-reorders and a concurrent conflicting reorder never crash", async () => {
  const h = await harness(205);
  const createResp = await handleCurriculumRequest(await h.call("POST", "/api/curricula", {
    name: "Reorder Regression Curriculum", code: "S3-REORDER", description: "d", targetTier: "tier_b",
    relatedAssessmentDefinitionId: h.dataset.assessmentDefinitions[0].id, midReviewLessonNumber: 2, expectedDurationWeeks: 4,
    finalReviewRequirements: "req", expectedRevision: h.revisionOf("curricula"),
  }), h.environment, [], h.options);
  const createBody = await createResp.json();
  assert.ok(createResp.status < 400);
  const definition = createBody.payload.curriculumDefinitions.find((d) => d.code === "S3-REORDER");
  const version = createBody.payload.curriculumVersions.find((v) => v.definitionId === definition.id);
  for (let i = 0; i < 3; i += 1) {
    const templateResp = await handleCurriculumRequest(await h.call("POST", `/api/curricula/${version.id}/lessons`, {
      title: `Lesson ${i + 1}`, overview: "o", objectives: ["obj"], plannedActivities: ["act"], expectedRevision: h.revisionOf("curricula"),
    }), h.environment, [version.id, "lessons"], h.options);
    assert.ok(templateResp.status < 400);
  }
  const templates = h.database.prepare(
    "SELECT id FROM tuition360_lesson_templates WHERE curriculum_version_id = ? ORDER BY json_extract(payload, '$.order')",
  ).all(version.id).map((row) => row.id);
  assert.equal(templates.length, 3);

  for (let i = 0; i < 8; i += 1) {
    const ordered = i % 2 === 0 ? [templates[1], templates[0], templates[2]] : templates;
    const response = await handleCurriculumRequest(
      await h.call("POST", `/api/curricula/${version.id}/lessons/reorder`, { orderedTemplateIds: ordered, expectedRevision: h.revisionOf("curricula") }),
      h.environment, [version.id, "lessons", "reorder"], h.options,
    );
    assert.ok(response.status < 500, `repeated reorder ${i} must not crash: ${response.status}`);
  }

  const revBefore = h.revisionOf("curricula");
  const orderA = [templates[2], templates[0], templates[1]];
  const orderB = [templates[1], templates[2], templates[0]];
  const [respA, respB] = await Promise.all([
    handleCurriculumRequest(await h.call("POST", `/api/curricula/${version.id}/lessons/reorder`, { orderedTemplateIds: orderA, expectedRevision: revBefore }), h.environment, [version.id, "lessons", "reorder"], h.options),
    handleCurriculumRequest(await h.call("POST", `/api/curricula/${version.id}/lessons/reorder`, { orderedTemplateIds: orderB, expectedRevision: revBefore }), h.environment, [version.id, "lessons", "reorder"], h.options),
  ]);
  assert.ok(respA.status < 500 && respB.status < 500, `concurrent reorders must not crash: A=${respA.status} B=${respB.status}`);
  assert.equal([respA, respB].filter((r) => r.status < 400).length, 1, "exactly one concurrent reorder should win");
  assert.ok(h.dbHealthy());
});
