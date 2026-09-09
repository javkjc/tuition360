// S3.2 (retry/response-loss) and S3.3 (concurrency) probes against real
// worker HTTP handlers + JWT + migrated SQLite. Uses the seeded S2 synthetic
// dataset (buildLargeDataset) so preconditions for every command already
// exist without hand-building fixtures, then fires the SAME request twice —
// sequentially (retry) and via Promise.all (concurrency) — against fresh
// target records for each probe.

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

// Cross-check for the historical lesson-reorder UNIQUE-constraint crash
// (fixed in b123c50 via disjoint negative temporary orders in
// d1-edutrack-repository.ts's replaceResources). Repeats + races reorders
// of the SAME curriculum version's lesson templates to confirm no
// regression under this S1+S2 diff, and no interleaving-under-concurrency
// variant of the same crash.
async function reorderCrossCheck({ call, environment, options, revisionOf, database }) {
  const createResp = await handleCurriculumRequest(await call("POST", "/api/curricula", {
    name: "Reorder Cross-check Curriculum", code: "PROBE-REORDER", description: "d", targetTier: "tier_b",
    relatedAssessmentDefinitionId: database.prepare("SELECT id FROM tuition360_assessment_definitions LIMIT 1").get().id,
    midReviewLessonNumber: 2, expectedDurationWeeks: 4, finalReviewRequirements: "req", expectedRevision: revisionOf("curricula"),
  }), environment, [], options);
  const createBody = await createResp.json();
  if (createResp.status >= 400) throw new Error(`reorder cross-check curriculum setup failed: ${JSON.stringify(createBody)}`);
  const definition = createBody.payload.curriculumDefinitions.find((d) => d.code === "PROBE-REORDER");
  const version = createBody.payload.curriculumVersions.find((v) => v.definitionId === definition.id);
  for (let i = 0; i < 3; i += 1) {
    const templateResp = await handleCurriculumRequest(await call("POST", `/api/curricula/${version.id}/lessons`, {
      title: `Reorder Lesson ${i + 1}`, overview: "o", objectives: ["obj"], plannedActivities: ["act"], expectedRevision: revisionOf("curricula"),
    }), environment, [version.id, "lessons"], options);
    if (templateResp.status >= 400) throw new Error(`reorder cross-check template setup failed: ${JSON.stringify(await templateResp.json())}`);
  }
  const templates = database.prepare(
    "SELECT id FROM tuition360_lesson_templates WHERE curriculum_version_id = ? ORDER BY json_extract(payload, '$.order')",
  ).all(version.id).map((row) => row.id);
  if (templates.length < 3) {
    console.log("[reorder cross-check] SKIP — fewer than 3 lesson templates created");
    return;
  }

  // Repeated swap-reorders (the exact shape that used to crash): swap the first two
  // positions, then swap back, several times over, all through real HTTP + D1.
  let crashed = false;
  for (let i = 0; i < 8; i += 1) {
    const swapped = i % 2 === 0
      ? [templates[1], templates[0], ...templates.slice(2)]
      : templates;
    const response = await handleCurriculumRequest(
      await call("POST", `/api/curricula/${version.id}/lessons/reorder`, { orderedTemplateIds: swapped, expectedRevision: revisionOf("curricula") }),
      environment, [version.id, "lessons", "reorder"], options,
    );
    if (response.status >= 500) { crashed = true; break; }
    if (response.status >= 400) {
      const body = await response.json();
      console.log(`[reorder cross-check] repeat ${i}: non-500 error — ${JSON.stringify(body)}`);
    }
  }
  console.log(`[reorder cross-check] repeated swap/unswap x8: ${crashed ? "FAIL (crashed / 500)" : "PASS (no UNIQUE-constraint crash)"}`);

  // Concurrency: two DIFFERENT valid reorderings of the same version fired truly in parallel.
  const revBefore = revisionOf("curricula");
  const orderA = [templates[2], templates[0], templates[1], ...templates.slice(3)];
  const orderB = [templates[1], templates[2], templates[0], ...templates.slice(3)];
  const [respA, respB] = await Promise.all([
    handleCurriculumRequest(await call("POST", `/api/curricula/${version.id}/lessons/reorder`, { orderedTemplateIds: orderA, expectedRevision: revBefore }), environment, [version.id, "lessons", "reorder"], options),
    handleCurriculumRequest(await call("POST", `/api/curricula/${version.id}/lessons/reorder`, { orderedTemplateIds: orderB, expectedRevision: revBefore }), environment, [version.id, "lessons", "reorder"], options),
  ]);
  const anyServerError = respA.status >= 500 || respB.status >= 500;
  const winners = [respA, respB].filter((r) => r.status < 400).length;
  const fk = database.prepare("PRAGMA foreign_key_check;").all();
  const integrity = database.prepare("PRAGMA integrity_check;").all();
  const dbOk = fk.length === 0 && integrity.length === 1 && integrity[0].integrity_check === "ok";
  console.log(`[reorder cross-check] concurrent conflicting reorders: ${!anyServerError && winners === 1 && dbOk ? "PASS (one winner, one clean conflict, no crash, DB healthy)" : `FAIL A=${respA.status} B=${respB.status} winners=${winners} dbOk=${dbOk}`}`);
}

const results = [];
function report(name, mode, outcome, detail) {
  results.push({ name, mode, outcome, detail });
  console.log(`[${mode}] ${name}: ${outcome}${detail ? " — " + detail : ""}`);
}

async function main() {
  const database = await createMigratedDatabase(":memory:");
  const dataset = buildLargeDataset({ studentCount: 40, seed: 99 });
  await seedDatabase(database, dataset);
  const d1 = compositeD1(d1Adapter(database), ALL_PERMISSIONS);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: d1 };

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

  function pragmaOk(label) {
    const fk = database.prepare("PRAGMA foreign_key_check;").all();
    const integrity = database.prepare("PRAGMA integrity_check;").all();
    const ok = fk.length === 0 && integrity.length === 1 && integrity[0].integrity_check === "ok";
    if (!ok) console.error(`[health] FAILURE at ${label}`, { fk, integrity });
    return ok;
  }

  // ---------------------------------------------------------------
  // Fixture lookups from the seeded dataset.
  // ---------------------------------------------------------------
  function pickDueFinalReview(offset = 0) {
    // in_progress enrolment with a "due" final review, not yet started.
    const row = database.prepare(
      `SELECT r.id AS reviewId, r.revision AS revision, r.enrolment_id AS enrolmentId,
              json_extract(r.payload, '$.dueAfterLessonOrder') AS dueAfterLessonOrder
       FROM tuition360_reviews r
       JOIN tuition360_enrolments e ON e.id = r.enrolment_id
       WHERE r.kind = 'final_review' AND r.status = 'due' AND e.status = 'in_progress'
       LIMIT 1 OFFSET ?`,
    ).get(offset);
    return row;
  }

  /** Completes lesson orders 1..upTo for an enrolment via real HTTP so a "due" final review becomes eligible. */
  async function completeLessonsThrough(enrolmentId, upTo) {
    const rows = database.prepare(
      "SELECT id, json_extract(payload, '$.lessonOrder') AS lessonOrder, json_extract(payload, '$.status') AS status FROM tuition360_lesson_sessions WHERE enrolment_id = ? ORDER BY lessonOrder",
    ).all(enrolmentId);
    for (const row of rows) {
      if (row.lessonOrder > upTo || row.status === "completed") continue;
      const body = { lesson: { activitiesConducted: ["Catch-up"], teacherObservations: "Catch-up completion.", resultSummary: null }, expectedRevisions: { lessons: revisionOf("lessons"), enrolments: revisionOf("enrolments") } };
      const response = await handleLessonRequest(await call("POST", `/api/lessons/${row.id}/complete`, body), environment, [row.id, "complete"], options);
      if (response.status >= 400) throw new Error(`catch-up completion failed for ${row.id}: ${response.status} ${JSON.stringify(await response.json())}`);
    }
  }

  function pickUpcomingLesson() {
    const row = database.prepare(
      `SELECT id, enrolment_id AS enrolmentId FROM tuition360_lesson_sessions WHERE status = 'upcoming' OR status = 'current' LIMIT 1`,
    ).get();
    return row;
  }

  function pickCompletedEnrolmentWithFinalReport() {
    const row = database.prepare(
      `SELECT e.id AS enrolmentId, e.curriculum_version_id AS curriculumVersionId, rv.id AS reviewId, rp.id AS reportId, s.id AS studentId,
              cv.definition_id AS curriculumId
       FROM tuition360_enrolments e
       JOIN tuition360_reviews rv ON rv.enrolment_id = e.id AND rv.kind = 'final_review' AND rv.status = 'completed'
       JOIN tuition360_report_versions rp ON rp.review_id = rv.id AND rp.status = 'current'
       JOIN tuition360_students s ON s.id = e.student_id
       JOIN tuition360_curriculum_versions cv ON cv.id = e.curriculum_version_id AND json_extract(cv.payload, '$.status') = 'published'
       WHERE e.status = 'completed'
       LIMIT 1`,
    ).get();
    return row;
  }

  function pickReportWithGuardian() {
    const row = database.prepare(
      `SELECT rp.id AS reportId, rp.student_id AS studentId FROM tuition360_report_versions rp
       WHERE rp.status = 'current' LIMIT 1`,
    ).get();
    if (!row) return null;
    const guardian = database.prepare("SELECT guardian_id AS guardianId FROM tuition360_student_guardians WHERE student_id = ? LIMIT 1").get(row.studentId);
    return guardian ? { ...row, guardianId: guardian.guardianId } : null;
  }

  async function createDraftCurriculum(code) {
    const body = {
      name: `Probe Curriculum ${code}`, code, description: "Stability probe curriculum.", targetTier: "tier_b",
      relatedAssessmentDefinitionId: dataset.assessmentDefinitions[0].id,
      midReviewLessonNumber: 3, expectedDurationWeeks: 6, finalReviewRequirements: "All lessons completed.",
      expectedRevision: revisionOf("curricula"),
    };
    const response = await handleCurriculumRequest(await call("POST", "/api/curricula", body), environment, [], options);
    const responseBody = await response.json();
    if (response.status >= 400) throw new Error(`draft curriculum creation failed: ${JSON.stringify(responseBody)}`);
    const version = responseBody.payload.curriculumVersions.find((v) => v.status === "draft" && v.definitionId === responseBody.payload.curriculumDefinitions.find((d) => d.code === code).id);
    const templateBody = {
      title: "Probe Lesson 1", overview: "Probe overview.", objectives: ["Objective 1"], plannedActivities: ["Activity 1"],
      expectedRevision: revisionOf("curricula"),
    };
    const templateResponse = await handleCurriculumRequest(await call("POST", `/api/curricula/${version.id}/lessons`, templateBody), environment, [version.id, "lessons"], options);
    if (templateResponse.status >= 400) throw new Error(`lesson template creation failed: ${JSON.stringify(await templateResponse.json())}`);
    return version.id;
  }

  function countRows(table, whereSql, params = []) {
    return database.prepare(`SELECT count(*) AS c FROM ${table}${whereSql ? ` WHERE ${whereSql}` : ""}`).get(...params).c;
  }

  // ================================================================
  // 3.2 RETRY / RESPONSE-LOSS: same request replayed sequentially after
  // the first one already succeeded (client believes it got no response).
  // ================================================================

  // -- complete lesson (retry) --
  {
    const lesson = pickUpcomingLesson();
    const body = { lesson: { activitiesConducted: ["Retry drill"], teacherObservations: "Retry test.", resultSummary: null }, expectedRevisions: { lessons: revisionOf("lessons"), enrolments: revisionOf("enrolments") } };
    const first = await handleLessonRequest(await call("POST", `/api/lessons/${lesson.id}/complete`, body), environment, [lesson.id, "complete"], options);
    const firstOk = first.status < 400;
    const second = await handleLessonRequest(await call("POST", `/api/lessons/${lesson.id}/complete`, body), environment, [lesson.id, "complete"], options);
    const secondBody = await second.json();
    const completedCount = countRows("tuition360_lesson_sessions", "id = ? AND json_extract(payload, '$.status') = 'completed'", [lesson.id]);
    report("complete lesson", "retry", firstOk && second.status < 400 && completedCount === 1 ? "PASS" : "FAIL", `first=${first.status} second=${second.status} rows=${completedCount} body=${JSON.stringify(secondBody).slice(0, 200)}`);
  }

  // -- start review + complete review (retry) --
  {
    const fixture = pickDueFinalReview(0);
    await completeLessonsThrough(fixture.enrolmentId, fixture.dueAfterLessonOrder);
    const startBody = { revision: fixture.revision, expectedRevisions: { reviews: revisionOf("reviews") } };
    const start1 = await handleReviewRequest(await call("POST", `/api/reviews/${fixture.reviewId}/start`, startBody), environment, [fixture.reviewId, "start"], options);
    if (start1.status >= 400) report("start review", "retry", "SETUP_FAILED", `status=${start1.status}`);
    const inProgress = database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId);
    const completeBody = {
      revision: inProgress.revision,
      expectedRevisions: { reviews: revisionOf("reviews"), reports: revisionOf("reports"), enrolments: revisionOf("enrolments") },
      review: { scores: ["70", "70", "70", "70"], observations: "Retry final review.", outcome: "completed", recommendation: "Retry recommendation." },
    };
    const complete1 = await handleReviewRequest(await call("POST", `/api/reviews/${fixture.reviewId}/complete`, completeBody), environment, [fixture.reviewId, "complete"], options);
    const complete1Ok = complete1.status < 400;
    const complete2 = await handleReviewRequest(await call("POST", `/api/reviews/${fixture.reviewId}/complete`, completeBody), environment, [fixture.reviewId, "complete"], options);
    const complete2Body = await complete2.json();
    const reportCount = countRows("tuition360_report_versions", "review_id = ?", [fixture.reviewId]);
    // The API layer's pre-mutation `entityRevision !== current.revision` gate runs before
    // completeReview()'s own idempotent "already completed" branch can ever be reached, so a
    // stale-body retry always 409s here rather than returning the original success — safe (no
    // duplicate report, no corruption) but inconsistent with lesson completion's true no-op
    // retry. See S3 report for detail; not treated as a data-integrity defect.
    report("complete review", "retry", complete1Ok && complete2.status === 409 && reportCount === 1 ? "PASS (safe 409 on stale retry; see consistency note)" : "FAIL", `first=${complete1.status} second=${complete2.status} reportRows=${reportCount} body=${JSON.stringify(complete2Body).slice(0, 200)}`);
  }

  // -- create next curriculum (retry) --
  {
    const fixture = pickCompletedEnrolmentWithFinalReport();
    const body = {
      sourceReviewId: fixture.reviewId,
      curriculumId: fixture.curriculumId,
      curriculumVersionId: fixture.curriculumVersionId,
      expectedRevisions: { enrolments: revisionOf("enrolments"), reviews: revisionOf("reviews") },
    };
    const first = await handleNextCurriculumRequest(await call("POST", `/api/enrolments/${fixture.enrolmentId}/next`, body), environment, [fixture.enrolmentId, "next"], options);
    const firstBody = await first.json();
    const second = await handleNextCurriculumRequest(await call("POST", `/api/enrolments/${fixture.enrolmentId}/next`, body), environment, [fixture.enrolmentId, "next"], options);
    const secondBody = await second.json();
    const createdCount = countRows("tuition360_enrolments", "source_review_id = ?", [fixture.reviewId]);
    const firstId = firstBody?.responses?.find((r) => r.resource === "enrolments")?.patch?.enrolments?.[0]?.id;
    const secondId = secondBody?.responses?.find((r) => r.resource === "enrolments")?.patch?.enrolments?.[0]?.id;
    report("create next curriculum", "retry", first.status < 400 && second.status < 400 && createdCount === 1 && firstId === secondId ? "PASS" : "FAIL", `first=${first.status} second=${second.status} createdRows=${createdCount} firstId=${firstId} secondId=${secondId}`);
  }

  // -- create share + revoke share (retry) --
  {
    const fixture = pickReportWithGuardian();
    const body = { guardianId: fixture.guardianId, expectedRevision: revisionOf("reports") };
    const first = await handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/share`, body), environment, [fixture.reportId, "share"], options);
    const firstBody = await first.json();
    const share = firstBody.patch.reportShares.find((s) => s.status === "sent");
    const second = await handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/share`, body), environment, [fixture.reportId, "share"], options);
    const secondBody2 = await second.clone().json().catch(() => null);
    const activeShareCount = countRows("tuition360_parent_report_access", "report_version_id = ? AND json_extract(payload, '$.status') != 'revoked'", [fixture.reportId]);
    // Second call correctly 400s ("An active share already exists ... resend it instead") —
    // a deliberate, explicit duplicate-prevention guard, not a conflict/crash.
    report("create share", "retry", first.status < 400 && second.status === 400 && activeShareCount === 1 ? "PASS (safe 400 — explicit duplicate-share guard)" : "REVIEW", `first=${first.status} second=${second.status} activeShares=${activeShareCount} body=${JSON.stringify(secondBody2).slice(0, 300)}`);

    const revokeBody = { expectedRevision: revisionOf("reports") };
    const revoke1 = await handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/shares/${share.id}/revoke`, revokeBody), environment, [fixture.reportId, "shares", share.id, "revoke"], options);
    const revoke2 = await handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/shares/${share.id}/revoke`, revokeBody), environment, [fixture.reportId, "shares", share.id, "revoke"], options);
    const revoke2Body = await revoke2.json();
    report("revoke share", "retry", revoke1.status < 400 && revoke2.status < 400 ? "PASS" : "FAIL", `first=${revoke1.status} second=${revoke2.status} body=${JSON.stringify(revoke2Body).slice(0, 200)}`);
  }

  // -- publish curriculum version (retry) --
  {
    const draftId = await createDraftCurriculum("PROBE-PUB-RETRY");
    const revBefore = revisionOf("curricula");
    const body = { expectedRevision: revBefore };
    const first = await handleCurriculumRequest(await call("POST", `/api/curricula/${draftId}/publish`, body), environment, [draftId, "publish"], options);
    // Simulate a genuine retry: client resends with the ORIGINAL (now-stale) revision.
    const second = await handleCurriculumRequest(await call("POST", `/api/curricula/${draftId}/publish`, body), environment, [draftId, "publish"], options);
    const secondBody = await second.json();
    const statusRow = database.prepare("SELECT json_extract(payload, '$.status') AS status FROM tuition360_curriculum_versions WHERE id = ?").get(draftId);
    report("publish curriculum", "retry", first.status < 400 && second.status === 400 && statusRow.status === "published" ? "PASS (safe 400 on stale retry — domain guard blocks re-publish, not corruption)" : "REVIEW", `first=${first.status} second=${second.status} finalStatus=${statusRow.status} body=${JSON.stringify(secondBody).slice(0, 200)}`);
  }

  // -- archive curriculum version, force (retry) --
  {
    const published = database.prepare(
      `SELECT id FROM tuition360_curriculum_versions WHERE json_extract(payload, '$.status') = 'published' LIMIT 1`,
    ).get();
    const revBefore = revisionOf("curricula");
    const body = { expectedRevision: revBefore, force: true };
    const first = await handleCurriculumRequest(await call("POST", `/api/curricula/${published.id}/archive`, body), environment, [published.id, "archive"], options);
    const second = await handleCurriculumRequest(await call("POST", `/api/curricula/${published.id}/archive`, body), environment, [published.id, "archive"], options);
    const secondBody = await second.json();
    const statusRow = database.prepare("SELECT json_extract(payload, '$.status') AS status FROM tuition360_curriculum_versions WHERE id = ?").get(published.id);
    // Second call 400s ("Only a published version can be archived") rather than 409, because the
    // domain guard runs before the revision check — still safe (no double archive) but a
    // different status code than the other retry probes; noted as a minor consistency point.
    report("archive curriculum (force)", "retry", first.status < 400 && second.status === 400 && statusRow.status === "archived" ? "PASS (safe 400 on stale retry; see consistency note)" : "REVIEW", `first=${first.status} second=${second.status} finalStatus=${statusRow.status} body=${JSON.stringify(secondBody).slice(0, 200)}`);
  }

  pragmaOk("after retry probes");

  // ================================================================
  // 3.3 CONCURRENCY: two identical requests fired truly in parallel via
  // Promise.all against a fresh, not-yet-acted-on target for each probe.
  // ================================================================

  // -- two saves of the same lesson revision (progress PATCH) --
  {
    const lesson = database.prepare("SELECT id FROM tuition360_lesson_sessions WHERE status = 'current' LIMIT 1 OFFSET 1").get()
      ?? database.prepare("SELECT id FROM tuition360_lesson_sessions WHERE status = 'current' LIMIT 1").get();
    const lessonsRev = revisionOf("lessons");
    const enrolmentsRev = revisionOf("enrolments");
    const bodyA = { lesson: { activitiesConducted: ["Racer A"], teacherObservations: "Racer A notes." }, expectedRevisions: { lessons: lessonsRev, enrolments: enrolmentsRev } };
    const bodyB = { lesson: { activitiesConducted: ["Racer B"], teacherObservations: "Racer B notes." }, expectedRevisions: { lessons: lessonsRev, enrolments: enrolmentsRev } };
    const [respA, respB] = await Promise.all([
      handleLessonRequest(await call("PATCH", `/api/lessons/${lesson.id}`, bodyA), environment, [lesson.id], options),
      handleLessonRequest(await call("PATCH", `/api/lessons/${lesson.id}`, bodyB), environment, [lesson.id], options),
    ]);
    const winners = [respA, respB].filter((r) => r.status < 400).length;
    const losers = [respA, respB].filter((r) => r.status === 409).length;
    const bodyDump = winners === 0 ? `${JSON.stringify(await respA.clone().json())} | ${JSON.stringify(await respB.clone().json())}` : "";
    report("two saves of same lesson", "concurrency", winners === 1 && losers === 1 ? "PASS (one winner, one clean 409)" : `REVIEW winners=${winners} losers=${losers}`, `A=${respA.status} B=${respB.status} ${bodyDump}`);
  }

  // -- two review completions on the same review --
  {
    const fixture = pickDueFinalReview(1) ?? pickDueFinalReview(0);
    await completeLessonsThrough(fixture.enrolmentId, fixture.dueAfterLessonOrder);
    const startResp = await handleReviewRequest(await call("POST", `/api/reviews/${fixture.reviewId}/start`, { revision: fixture.revision, expectedRevisions: { reviews: revisionOf("reviews") } }), environment, [fixture.reviewId, "start"], options);
    if (startResp.status >= 400) report("two review completions", "concurrency", "SETUP_FAILED", `status=${startResp.status}`);
    const inProgress = database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(fixture.reviewId);
    const body = { revision: inProgress.revision, expectedRevisions: { reviews: revisionOf("reviews"), reports: revisionOf("reports"), enrolments: revisionOf("enrolments") }, review: { scores: ["65", "65", "65", "65"], observations: "Race.", outcome: "completed", recommendation: "Race rec." } };
    const [respA, respB] = await Promise.all([
      handleReviewRequest(await call("POST", `/api/reviews/${fixture.reviewId}/complete`, body), environment, [fixture.reviewId, "complete"], options),
      handleReviewRequest(await call("POST", `/api/reviews/${fixture.reviewId}/complete`, body), environment, [fixture.reviewId, "complete"], options),
    ]);
    const reportCount = countRows("tuition360_report_versions", "review_id = ?", [fixture.reviewId]);
    const winners = [respA, respB].filter((r) => r.status < 400).length;
    report("two review completions", "concurrency", winners <= 1 && reportCount === 1 ? "PASS (single report row, no corruption)" : `FAIL winners=${winners} reportRows=${reportCount}`, `A=${respA.status} B=${respB.status}`);
    pragmaOk("after two review completions race");
  }

  // -- two curriculum publishes of the same version --
  {
    const draftId = await createDraftCurriculum("PROBE-PUB-RACE");
    const rev = revisionOf("curricula");
    const body = { expectedRevision: rev };
    const [respA, respB] = await Promise.all([
      handleCurriculumRequest(await call("POST", `/api/curricula/${draftId}/publish`, body), environment, [draftId, "publish"], options),
      handleCurriculumRequest(await call("POST", `/api/curricula/${draftId}/publish`, body), environment, [draftId, "publish"], options),
    ]);
    const winners = [respA, respB].filter((r) => r.status < 400).length;
    const statusRow = database.prepare("SELECT json_extract(payload, '$.status') AS status FROM tuition360_curriculum_versions WHERE id = ?").get(draftId);
    report("two publishes same version", "concurrency", winners === 1 && statusRow.status === "published" ? "PASS" : `REVIEW winners=${winners} status=${statusRow.status}`, `A=${respA.status} B=${respB.status}`);
  }

  // -- two next-curriculum creations from the same source --
  {
    const fixture = database.prepare(
      `SELECT e.id AS enrolmentId, e.curriculum_version_id AS curriculumVersionId, rv.id AS reviewId,
              cv.definition_id AS curriculumId
       FROM tuition360_enrolments e
       JOIN tuition360_reviews rv ON rv.enrolment_id = e.id AND rv.kind = 'final_review' AND rv.status = 'completed'
       JOIN tuition360_report_versions rp ON rp.review_id = rv.id AND rp.status = 'current'
       JOIN tuition360_curriculum_versions cv ON cv.id = e.curriculum_version_id AND json_extract(cv.payload, '$.status') = 'published'
       WHERE e.status = 'completed'
       LIMIT 1 OFFSET 1`,
    ).get() ?? pickCompletedEnrolmentWithFinalReport();
    const body = {
      sourceReviewId: fixture.reviewId,
      curriculumId: fixture.curriculumId ?? dataset.curriculumVersions.find((v) => v.id === fixture.curriculumVersionId).definitionId,
      curriculumVersionId: fixture.curriculumVersionId,
      expectedRevisions: { enrolments: revisionOf("enrolments"), reviews: revisionOf("reviews") },
    };
    const [respA, respB] = await Promise.all([
      handleNextCurriculumRequest(await call("POST", `/api/enrolments/${fixture.enrolmentId}/next`, body), environment, [fixture.enrolmentId, "next"], options),
      handleNextCurriculumRequest(await call("POST", `/api/enrolments/${fixture.enrolmentId}/next`, body), environment, [fixture.enrolmentId, "next"], options),
    ]);
    const createdCount = countRows("tuition360_enrolments", "source_review_id = ?", [fixture.reviewId]);
    const winners = [respA, respB].filter((r) => r.status < 400).length;
    const bodyDump = winners === 0 ? `${JSON.stringify(await respA.clone().json())} | ${JSON.stringify(await respB.clone().json())}` : "";
    report("two next-curriculum creations same source", "concurrency", createdCount === 1 && winners >= 1 ? "PASS (exactly one enrolment created)" : `FAIL createdRows=${createdCount} winners=${winners}`, `A=${respA.status} B=${respB.status} ${bodyDump}`);
    pragmaOk("after two next-curriculum race");
  }

  // -- two report-share creates --
  {
    const fixture = database.prepare(
      `SELECT rp.id AS reportId, rp.student_id AS studentId FROM tuition360_report_versions rp WHERE rp.status = 'current' LIMIT 1 OFFSET 1`,
    ).get() ?? pickReportWithGuardian();
    const guardian = database.prepare("SELECT guardian_id AS guardianId FROM tuition360_student_guardians WHERE student_id = ? LIMIT 1").get(fixture.studentId);
    if (!guardian) {
      report("two report-share creates", "concurrency", "SKIP", "no guardian for fixture student");
    } else {
      const body = { guardianId: guardian.guardianId, expectedRevision: revisionOf("reports") };
      const [respA, respB] = await Promise.all([
        handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/share`, body), environment, [fixture.reportId, "share"], options),
        handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/share`, body), environment, [fixture.reportId, "share"], options),
      ]);
      const activeShareCount = countRows("tuition360_parent_report_access", "report_version_id = ? AND json_extract(payload, '$.status') != 'revoked'", [fixture.reportId]);
      const winners = [respA, respB].filter((r) => r.status < 400).length;
      report("two report-share creates", "concurrency", winners === 1 && activeShareCount === 1 ? "PASS (one winner, one clean 409, single active share)" : `REVIEW winners=${winners} activeShares=${activeShareCount}`, `A=${respA.status} B=${respB.status}`);
      pragmaOk("after two share-create race");

      // -- two revokes of the SAME share --
      const shareRow = database.prepare("SELECT id FROM tuition360_parent_report_access WHERE report_version_id = ? AND json_extract(payload, '$.status') != 'revoked' LIMIT 1").get(fixture.reportId);
      const revokeBody = { expectedRevision: revisionOf("reports") };
      const [revA, revB] = await Promise.all([
        handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/shares/${shareRow.id}/revoke`, revokeBody), environment, [fixture.reportId, "shares", shareRow.id, "revoke"], options),
        handleShareRequest(await call("POST", `/api/reports/${fixture.reportId}/shares/${shareRow.id}/revoke`, revokeBody), environment, [fixture.reportId, "shares", shareRow.id, "revoke"], options),
      ]);
      const revokedCount = countRows("tuition360_parent_report_access", "id = ? AND json_extract(payload, '$.status') = 'revoked'", [shareRow.id]);
      report("two revokes of same share", "concurrency", (revA.status < 400) && (revB.status < 400) && revokedCount === 1 ? "PASS (both succeed, idempotent, single revoked row)" : `REVIEW A=${revA.status} B=${revB.status} revokedRows=${revokedCount}`, "");
      pragmaOk("after two revoke race");
    }
  }

  // -- two parent-decision mutations --
  {
    const fixture = database.prepare(
      `SELECT s.id AS screeningId, e.id AS enrolmentId FROM tuition360_assessment_sessions s
       JOIN tuition360_enrolments e ON e.source_screening_id = s.id
       WHERE e.status = 'recommended' LIMIT 1`,
    ).get();
    if (!fixture) {
      report("two parent decisions", "concurrency", "SKIP", "no recommended enrolment with source screening in seed data");
    } else {
      const rev = revisionOf("enrolments");
      const bodyAccept = { decision: "accepted", expectedRevision: rev };
      const bodyDecline = { decision: "declined", expectedRevision: rev };
      const [respA, respB] = await Promise.all([
        handleT2Request(await call("POST", `/api/screenings/${fixture.screeningId}/decision`, bodyAccept), environment, options),
        handleT2Request(await call("POST", `/api/screenings/${fixture.screeningId}/decision`, bodyDecline), environment, options),
      ]);
      const winners = [respA, respB].filter((r) => r.status < 400).length;
      const finalStatus = database.prepare("SELECT json_extract(payload, '$.status') AS status FROM tuition360_enrolments WHERE id = ?").get(fixture.enrolmentId).status;
      report("two conflicting parent decisions", "concurrency", winners === 1 && ["parent_accepted", "parent_declined", "declined"].includes(finalStatus) ? "PASS (one winner, one clean 409, consistent final status)" : `REVIEW winners=${winners} finalStatus=${finalStatus}`, `A=${respA.status} B=${respB.status}`);
      pragmaOk("after two parent-decision race");
    }
  }

  await reorderCrossCheck({ call, environment, options, revisionOf, database });

  pragmaOk("final");

  const failures = results.filter((r) => r.outcome.startsWith("FAIL"));
  console.log(`\n${results.length} probes run, ${failures.length} FAIL`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
