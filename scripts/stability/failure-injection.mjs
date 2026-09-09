// S3.4 — failure injection around the atomic write path. Every repository
// mutation (replaceResource(s), persistReviewMutation, persistNextEnrolment,
// persistLessonMutation, persistTakeHomeMutation) ends in exactly ONE real
// `this.database.batch(statements)` call, so a mid-batch failure is
// simulated by poisoning the LAST statement in that batch: every statement
// before it actually executes against real migrated SQLite inside the same
// BEGIN, then the poisoned one throws, forcing the batch wrapper's own
// ROLLBACK — the same atomicity contract real Cloudflare D1's batch() gives
// in production. This verifies the application does not report false
// success and leaves no partial/orphan rows after a real rollback.

import { buildLargeDataset } from "../perf/dataset.mjs";
import {
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, identityToken, d1Adapter, ALL_PERMISSIONS, BASE_ENVIRONMENT,
} from "../perf/harness.mjs";

import { handleLessonRequest } from "../../worker/lesson-api.ts";
import { handleReviewRequest } from "../../worker/review-api.ts";
import { handleNextCurriculumRequest } from "../../worker/next-curriculum-api.ts";
import { handleShareRequest } from "../../worker/share-api.ts";
import { handleCurriculumRequest } from "../../worker/curriculum-api.ts";
import { handleT2Request } from "../../worker/t2-api.ts";
import { handleT1Request } from "../../worker/t1-api.ts";

const results = [];
function report(name, outcome, detail) {
  results.push({ name, outcome, detail });
  console.log(`${name}: ${outcome}${detail ? " — " + detail : ""}`);
}

/** Wraps a D1-shaped adapter so its NEXT batch() call fails after executing every statement but the last for real, then rolls back. Armed once per call. */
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

async function main() {
  const database = await createMigratedDatabase(":memory:");
  const dataset = buildLargeDataset({ studentCount: 30, seed: 55 });
  await seedDatabase(database, dataset);
  const baseD1 = d1Adapter(database);
  const { privateKey, options } = await buildAuthOptions();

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

  function pragmaOk(label) {
    const fk = database.prepare("PRAGMA foreign_key_check;").all();
    const integrity = database.prepare("PRAGMA integrity_check;").all();
    const ok = fk.length === 0 && integrity.length === 1 && integrity[0].integrity_check === "ok";
    if (!ok) console.error(`[health] FAILURE at ${label}`, { fk, integrity });
    return ok;
  }

  /** Runs `attempt(environment)` against a poisoned DB, then verifies no partial write survived, then re-runs the SAME attempt against the real (unpoisoned) DB and verifies it now succeeds cleanly with no leftovers from the failed try. */
  async function probe(name, { snapshot, attempt, verifyClean, verifySucceeded }) {
    const before = snapshot();
    const poisonedD1 = compositeD1(poisonNextBatch(baseD1), ALL_PERMISSIONS);
    const poisonedEnv = { ...BASE_ENVIRONMENT, DB: poisonedD1 };
    let failedResponse;
    try {
      failedResponse = await attempt(poisonedEnv);
    } catch (error) {
      failedResponse = { status: 500, thrown: String(error) };
    }
    const afterFailure = snapshot();
    const cleanRollback = verifyClean(before, afterFailure);
    const reportedFailure = failedResponse.status >= 400;
    const healthAfterFailure = pragmaOk(`${name} after injected failure`);

    const realD1 = compositeD1(baseD1, ALL_PERMISSIONS);
    const realEnv = { ...BASE_ENVIRONMENT, DB: realD1 };
    const retryResponse = await attempt(realEnv);
    const afterRetry = snapshot();
    const retrySucceeded = retryResponse.status < 400 && verifySucceeded(afterFailure, afterRetry);
    const healthAfterRetry = pragmaOk(`${name} after clean retry`);

    const outcome = reportedFailure && cleanRollback && healthAfterFailure && retrySucceeded && healthAfterRetry ? "PASS" : "FAIL";
    report(name, outcome, `failureStatus=${failedResponse.status} cleanRollback=${cleanRollback} retryStatus=${retryResponse.status} retrySucceeded=${retrySucceeded}`);
  }

  // ---------------------------------------------------------------
  // Fixtures (re-derived from the same seeded dataset, same shapes as
  // mutation-probes.mjs; one fresh fixture per probe to avoid cross-talk).
  // ---------------------------------------------------------------
  async function completeLessonsThrough(env, enrolmentId, upTo) {
    const rows = database.prepare(
      "SELECT id, json_extract(payload, '$.lessonOrder') AS lessonOrder, json_extract(payload, '$.status') AS status FROM tuition360_lesson_sessions WHERE enrolment_id = ? ORDER BY lessonOrder",
    ).all(enrolmentId);
    for (const row of rows) {
      if (row.lessonOrder > upTo || row.status === "completed") continue;
      const body = { lesson: { activitiesConducted: ["Catch-up"], teacherObservations: "Catch-up.", resultSummary: null }, expectedRevisions: { lessons: revisionOf("lessons"), enrolments: revisionOf("enrolments") } };
      const response = await handleLessonRequest(await call("POST", `/api/lessons/${row.id}/complete`, body), env, [row.id, "complete"], options);
      if (response.status >= 400) throw new Error(`catch-up failed: ${JSON.stringify(await response.json())}`);
    }
  }

  // -- 1. Final review completion (review + report + enrolment atomically) --
  {
    const fixture = database.prepare(
      `SELECT r.id AS reviewId, r.revision AS revision, r.enrolment_id AS enrolmentId, json_extract(r.payload, '$.dueAfterLessonOrder') AS dueAfterLessonOrder
       FROM tuition360_reviews r JOIN tuition360_enrolments e ON e.id = r.enrolment_id
       WHERE r.kind = 'final_review' AND r.status = 'due' AND e.status = 'in_progress' LIMIT 1`,
    ).get();
    await completeLessonsThrough({ ...BASE_ENVIRONMENT, DB: compositeD1(baseD1, ALL_PERMISSIONS) }, fixture.enrolmentId, fixture.dueAfterLessonOrder);
    const startResp = await handleReviewRequest(await call("POST", `/api/reviews/${fixture.reviewId}/start`, { revision: fixture.revision, expectedRevisions: { reviews: revisionOf("reviews") } }), { ...BASE_ENVIRONMENT, DB: compositeD1(baseD1, ALL_PERMISSIONS) }, [fixture.reviewId, "start"], options);
    if (startResp.status >= 400) throw new Error(`review start setup failed: ${JSON.stringify(await startResp.json())}`);
    const inProgress = database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId);

    const attemptBody = () => ({
      revision: inProgress.revision,
      expectedRevisions: { reviews: revisionOf("reviews"), reports: revisionOf("reports"), enrolments: revisionOf("enrolments") },
      review: { scores: ["77", "77", "77", "77"], observations: "Failure-injection final review.", outcome: "completed", recommendation: "Injected." },
    });
    await probe("final review completion (review+report+enrolment)", {
      snapshot: () => ({
        reviewStatus: database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId)?.status,
        reportCount: countRows("tuition360_report_versions", "review_id = ?", [fixture.reviewId]),
        enrolmentStatus: database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(fixture.enrolmentId)?.status,
        revisions: { reviews: revisionOf("reviews"), reports: revisionOf("reports"), enrolments: revisionOf("enrolments") },
      }),
      attempt: async (env) => handleReviewRequest(await call("POST", `/api/reviews/${fixture.reviewId}/complete`, attemptBody()), env, [fixture.reviewId, "complete"], options),
      verifyClean: (before, after) => before.reviewStatus === after.reviewStatus && before.reportCount === after.reportCount && before.enrolmentStatus === after.enrolmentStatus && JSON.stringify(before.revisions) === JSON.stringify(after.revisions),
      verifySucceeded: (before, after) => after.reviewStatus === "completed" && after.reportCount === 1 && after.enrolmentStatus === "completed",
    });
  }

  // -- 2. Next-curriculum creation --
  {
    const fixture = database.prepare(
      `SELECT e.id AS enrolmentId, e.curriculum_version_id AS curriculumVersionId, rv.id AS reviewId, cv.definition_id AS curriculumId
       FROM tuition360_enrolments e
       JOIN tuition360_reviews rv ON rv.enrolment_id = e.id AND rv.kind = 'final_review' AND rv.status = 'completed'
       JOIN tuition360_report_versions rp ON rp.review_id = rv.id AND rp.status = 'current'
       JOIN tuition360_curriculum_versions cv ON cv.id = e.curriculum_version_id AND json_extract(cv.payload, '$.status') = 'published'
       WHERE e.status = 'completed' LIMIT 1`,
    ).get();
    const attemptBody = () => ({
      sourceReviewId: fixture.reviewId, curriculumId: fixture.curriculumId, curriculumVersionId: fixture.curriculumVersionId,
      expectedRevisions: { enrolments: revisionOf("enrolments"), reviews: revisionOf("reviews") },
    });
    await probe("next-curriculum creation", {
      snapshot: () => ({
        createdCount: countRows("tuition360_enrolments", "source_review_id = ?", [fixture.reviewId]),
        revisions: { enrolments: revisionOf("enrolments"), reviews: revisionOf("reviews") },
      }),
      attempt: async (env) => handleNextCurriculumRequest(await call("POST", `/api/enrolments/${fixture.enrolmentId}/next`, attemptBody()), env, [fixture.enrolmentId, "next"], options),
      verifyClean: (before, after) => before.createdCount === after.createdCount && JSON.stringify(before.revisions) === JSON.stringify(after.revisions),
      verifySucceeded: (before, after) => after.createdCount === 1,
    });
  }

  // -- 3. Curriculum publish --
  {
    const createResp = await handleCurriculumRequest(await call("POST", "/api/curricula", {
      name: "Failure Injection Curriculum", code: "PROBE-FI-PUB", description: "d", targetTier: "tier_b",
      relatedAssessmentDefinitionId: dataset.assessmentDefinitions[0].id, midReviewLessonNumber: 3, expectedDurationWeeks: 6,
      finalReviewRequirements: "req", expectedRevision: revisionOf("curricula"),
    }), { ...BASE_ENVIRONMENT, DB: compositeD1(baseD1, ALL_PERMISSIONS) }, [], options);
    const createBody = await createResp.json();
    const definition = createBody.payload.curriculumDefinitions.find((d) => d.code === "PROBE-FI-PUB");
    const version = createBody.payload.curriculumVersions.find((v) => v.definitionId === definition.id);
    const templateResp = await handleCurriculumRequest(await call("POST", `/api/curricula/${version.id}/lessons`, {
      title: "L1", overview: "o", objectives: ["obj"], plannedActivities: ["act"], expectedRevision: revisionOf("curricula"),
    }), { ...BASE_ENVIRONMENT, DB: compositeD1(baseD1, ALL_PERMISSIONS) }, [version.id, "lessons"], options);
    if (templateResp.status >= 400) throw new Error("template setup failed");

    await probe("curriculum publish", {
      snapshot: () => ({
        status: database.prepare("SELECT json_extract(payload, '$.status') AS status FROM tuition360_curriculum_versions WHERE id = ?").get(version.id)?.status,
        revision: revisionOf("curricula"),
      }),
      attempt: async (env) => handleCurriculumRequest(await call("POST", `/api/curricula/${version.id}/publish`, { expectedRevision: revisionOf("curricula") }), env, [version.id, "publish"], options),
      verifyClean: (before, after) => before.status === after.status && before.revision === after.revision,
      verifySucceeded: (before, after) => after.status === "published",
    });
  }

  // -- 4. Report-share creation --
  {
    const fixture = database.prepare(
      `SELECT rp.id AS reportId, rp.student_id AS studentId FROM tuition360_report_versions rp WHERE rp.status = 'current' LIMIT 1 OFFSET 3`,
    ).get();
    const guardian = database.prepare("SELECT guardian_id AS guardianId FROM tuition360_student_guardians WHERE student_id = ? LIMIT 1").get(fixture.studentId);
    await probe("report-share creation", {
      snapshot: () => ({
        activeShares: countRows("tuition360_parent_report_access", "report_version_id = ? AND json_extract(payload, '$.status') != 'revoked'", [fixture.reportId]),
        revision: revisionOf("reports"),
      }),
      attempt: async (env) => handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/share`, { guardianId: guardian.guardianId, expectedRevision: revisionOf("reports") }), env, [fixture.reportId, "share"], options),
      verifyClean: (before, after) => before.activeShares === after.activeShares && before.revision === after.revision,
      verifySucceeded: (before, after) => after.activeShares === 1,
    });
  }

  // -- 5. Report-share revocation --
  {
    const fixture = database.prepare(
      `SELECT id, report_version_id AS reportId FROM tuition360_parent_report_access WHERE json_extract(payload, '$.status') != 'revoked' LIMIT 1`,
    ).get();
    await probe("report-share revocation", {
      snapshot: () => ({
        status: database.prepare("SELECT json_extract(payload, '$.status') AS status FROM tuition360_parent_report_access WHERE id = ?").get(fixture.id)?.status,
        revision: revisionOf("reports"),
      }),
      attempt: async (env) => handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/shares/${fixture.id}/revoke`, { expectedRevision: revisionOf("reports") }), env, [fixture.reportId, "shares", fixture.id, "revoke"], options),
      verifyClean: (before, after) => before.status === after.status && before.revision === after.revision,
      verifySucceeded: (before, after) => after.status === "revoked",
    });
  }

  // -- 6. Screening completion (screenings + students + enrolments + reports atomically) --
  {
    const student = database.prepare("SELECT id FROM tuition360_students LIMIT 1 OFFSET 25").get();
    const startResp = await handleT2Request(await call("POST", "/api/screenings", { screening: { studentId: student.id }, expectedRevision: revisionOf("screenings") }), { ...BASE_ENVIRONMENT, DB: compositeD1(baseD1, ALL_PERMISSIONS) }, options);
    const startBody = await startResp.json();
    const screening = startBody.payload.assessmentSessions.find((item) => item.studentId === student.id && item.status === "draft");

    const attemptBody = () => ({
      screening: { scores: ["85", "85", "85", "85"], observations: "Failure-injection screening." },
      expectedRevision: revisionOf("screenings"),
      expectedRevisions: { screenings: revisionOf("screenings"), students: revisionOf("students"), enrolments: revisionOf("enrolments"), reports: revisionOf("reports") },
    });
    await probe("screening completion", {
      snapshot: () => ({
        status: database.prepare("SELECT json_extract(payload, '$.status') AS status FROM tuition360_assessment_sessions WHERE id = ?").get(screening.id)?.status,
        enrolmentCount: countRows("tuition360_enrolments", "student_id = ?", [student.id]),
        reportCount: countRows("tuition360_report_versions", "student_id = ? AND json_extract(payload, '$.type') = 'screening_evaluation'", [student.id]),
      }),
      attempt: async (env) => handleT2Request(await call("POST", `/api/screenings/${screening.id}/complete`, attemptBody()), env, options),
      verifyClean: (before, after) => before.status === after.status && before.enrolmentCount === after.enrolmentCount && before.reportCount === after.reportCount,
      verifySucceeded: (before, after) => after.status === "completed" && after.enrolmentCount === before.enrolmentCount + 1 && after.reportCount === before.reportCount + 1,
    });
  }

  // -- 7. Enrolment creation (from a recommended screening decision path is exercised above; here test the direct createEnrolment command) --
  {
    const student = database.prepare("SELECT id, json_extract(payload, '$.assignedTeacherId') AS teacherId FROM tuition360_students LIMIT 1 OFFSET 26").get();
    const version = database.prepare("SELECT id, definition_id AS definitionId FROM tuition360_curriculum_versions WHERE json_extract(payload, '$.status') = 'published' LIMIT 1").get();
    const attemptBody = () => ({
      enrolment: { studentId: student.id, curriculumId: version.definitionId, curriculumVersionId: version.id, teacherId: student.teacherId, startDate: null },
      expectedRevision: revisionOf("enrolments"),
    });
    await probe("direct enrolment creation", {
      snapshot: () => ({
        count: countRows("tuition360_enrolments", "student_id = ?", [student.id]),
        revision: revisionOf("enrolments"),
      }),
      attempt: async (env) => handleT1Request(await call("POST", "/api/enrolments", attemptBody()), env, options),
      verifyClean: (before, after) => before.count === after.count && before.revision === after.revision,
      verifySucceeded: (before, after) => after.count === before.count + 1,
    });
  }

  pragmaOk("final");

  const failures = results.filter((r) => r.outcome === "FAIL");
  console.log(`\n${results.length} probes run, ${failures.length} FAIL`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
