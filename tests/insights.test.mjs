// N4 management insight/operational analytics — real HTTP + JWT + migrated
// SQLite coverage for GET /api/insights, reusing the shared scripts/perf
// harness (same pattern as tests/work-queue-api.test.mjs).

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { emptyDatabase } from "../app/data/storage.ts";
import { buildInsightsSummary } from "../app/data/insights.ts";
import {
  BASE_ENVIRONMENT, ALL_PERMISSIONS,
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, makeCaller,
} from "../scripts/perf/harness.mjs";
import { handleInsights } from "../worker/insights-api.ts";

const TEACHER_PERMISSIONS = [
  "dashboard.read", "students.read", "screenings.read", "screenings.manage", "curricula.read",
  "enrolments.read", "enrolments.manage", "lessons.read", "lessons.manage", "take_home_notes.read",
  "take_home_notes.manage", "reviews.read", "reviews.manage", "reports.read", "reports.manage",
  "reports.publish", "parent_reports.manage",
]; // matches the TEACHER default role in application-manifest.ts — deliberately excludes curricula.manage

const NO_DASHBOARD_PERMISSIONS = TEACHER_PERMISSIONS.filter((permission) => permission !== "dashboard.read");

async function buildEnvironment({ permissions = ALL_PERMISSIONS } = {}) {
  const dataset = buildSeedDatabase();
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, permissions) };
  return { dataset, environment, privateKey, options };
}

test("GET /api/insights: real HTTP + JWT + migrated SQLite matches the service-level projection", async () => {
  const { dataset, environment, privateKey, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/insights");
  const response = await handleInsights(request, environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();
  const expected = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  assert.deepEqual(body, expected, "the real HTTP path must return exactly what the pure projection computes for the same dataset");
});

test("GET /api/insights: unauthenticated request is rejected", async () => {
  const { environment, options } = await buildEnvironment();
  const request = new Request("https://tuition.example.invalid/api/insights");
  const response = await handleInsights(request, environment, options);
  assert.ok([401, 403].includes(response.status), `expected an authentication/authorization failure, got ${response.status}`);
});

test("GET /api/insights: a caller without dashboard.read is rejected", async () => {
  const { environment, privateKey, options } = await buildEnvironment({ permissions: NO_DASHBOARD_PERMISSIONS });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/insights");
  const response = await handleInsights(request, environment, options);
  assert.equal(response.status, 403);
});

test("GET /api/insights: non-GET method is rejected", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/insights", {});
  const response = await handleInsights(request, environment, options);
  assert.equal(response.status, 405);
});

test("GET /api/insights: work-item permission filtering narrows the workload counts the same way it narrows /api/work-queue", async () => {
  const { environment, privateKey, options } = await buildEnvironment({ permissions: TEACHER_PERMISSIONS });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/insights");
  const response = await handleInsights(request, environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();
  const curriculumWorkload = body.workload.find((item) => item.category === "curriculum");
  assert.equal(curriculumWorkload.count, 0, "a role without curricula.manage must never be counted for curriculum-publish work items");
});

test("buildInsightsSummary: journey stage counts sum to the total student count and every stage has a drill-down href", () => {
  const dataset = buildSeedDatabase();
  const summary = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  const totalAcrossStages = summary.journeyStages.reduce((sum, stage) => sum + stage.count, 0);
  assert.equal(totalAcrossStages, summary.totalStudents);
  for (const stage of summary.journeyStages) assert.ok(stage.href.startsWith("/"), `stage ${stage.stage} must have a real drill-down href`);
});

test("buildInsightsSummary: E1 — a student with two concurrent independent NOW enrolments in different stages contributes to both stage buckets, not just one", () => {
  const dataset = buildSeedDatabase();
  const before = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  // STU-0001 already has ENR-j-2 (in_progress -> LESSON_DELIVERY). Add a second,
  // fully independent, freshly-enrolled enrolment for the same student in a
  // different curriculum -> a different journey stage (ENROLMENT).
  const secondEnrolment = {
    id: "ENR-e1-insights-test",
    studentId: "STU-0001",
    curriculumVersionId: "CV-acp-c-v1",
    teacherId: "STF-tan",
    startDate: null,
    expectedCompletionDate: null,
    completedAt: null,
    status: "enrolled",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    relationshipType: "independent",
    predecessorEnrolmentId: null,
  };
  const withSecondNow = { ...dataset, enrolments: [...dataset.enrolments, secondEnrolment] };
  const after = buildInsightsSummary(withSecondNow, ALL_PERMISSIONS);
  const beforeTotal = before.journeyStages.reduce((sum, stage) => sum + stage.count, 0);
  const afterTotal = after.journeyStages.reduce((sum, stage) => sum + stage.count, 0);
  assert.equal(beforeTotal, before.totalStudents, "baseline: one stage count per student, as today");
  assert.equal(afterTotal, after.totalStudents + 1, "adding a second concurrent NOW enrolment for one student must add a second stage count, not collapse to the student's single pick");
  const enrolmentStage = after.journeyStages.find((stage) => stage.stage === "ENROLMENT");
  const beforeEnrolmentStage = before.journeyStages.find((stage) => stage.stage === "ENROLMENT");
  assert.equal(enrolmentStage.count, (beforeEnrolmentStage?.count ?? 0) + 1, "the new enrolment's own ENROLMENT stage must be counted even though STU-0001 already has a different current-status enrolment elsewhere");
});

test("buildInsightsSummary: active vs historical enrolment counts are disjoint and match the raw enrolment statuses", () => {
  const dataset = buildSeedDatabase();
  const summary = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  // STANDALONE CORRECTNESS FIX, not E1-specific: aligned this definition to
  // progress.ts's isCurrentEnrolmentStatus, which already included
  // "parent_accepted" — a pre-existing inconsistency between the two
  // definitions. This changes the existing activeEnrolments metric for
  // every parent_accepted enrolment already in the system, independent of
  // E1. See app/data/insights.ts's own comment on ACTIVE_ENROLMENT_STATUSES.
  const active = dataset.enrolments.filter((enrolment) => enrolment.status === "parent_accepted" || enrolment.status === "enrolled" || enrolment.status === "in_progress").length;
  const historical = dataset.enrolments.filter((enrolment) => enrolment.status === "completed" || enrolment.status === "cancelled").length;
  assert.equal(summary.activeEnrolments, active);
  assert.equal(summary.historicalEnrolments, historical);
});

test("buildInsightsSummary: curriculum insights count active enrolments and completed cycles per curriculum, with published/draft version counts", () => {
  const dataset = buildSeedDatabase();
  const summary = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  assert.ok(summary.curricula.length > 0, "the seed dataset defines curricula");
  for (const curriculum of summary.curricula) {
    assert.ok(curriculum.activeEnrolments >= 0 && curriculum.completedCycles >= 0);
    assert.ok(curriculum.publishedVersions >= 0 && curriculum.draftVersions >= 0);
  }
  const total = summary.curricula.reduce((sum, curriculum) => sum + curriculum.activeEnrolments, 0);
  assert.equal(total, summary.activeEnrolments, "summing every curriculum's active enrolments must equal the centre-wide active enrolment count");
});

test("buildInsightsSummary: review outcomes only count completed reviews, grouped by kind and real outcome value", () => {
  const dataset = buildSeedDatabase();
  const summary = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  const totalCounted = summary.reviewOutcomes.reduce((sum, item) => sum + item.count, 0);
  const totalCompleted = dataset.reviews.filter((review) => review.status === "completed").length;
  assert.equal(totalCounted, totalCompleted);
  assert.ok(summary.reviewOutcomes.some((item) => item.kind === "final_review" && item.outcome === "completed"));
  assert.ok(summary.reviewOutcomes.some((item) => item.kind === "mid_review" && item.outcome === "progressing"));
});

test("buildInsightsSummary: report shares bucket a lazily-expired share (status not yet updated, but past expiresAt) as expired", () => {
  const dataset = buildSeedDatabase();
  const summary = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  // SHR-k-comp in the seed dataset carries status "viewed" but an expiresAt already in the past.
  const expiredBucket = summary.reportShares.find((item) => item.bucket === "expired");
  assert.ok(expiredBucket && expiredBucket.count >= 1, "a share past its expiry must be counted as expired even if its stored status still says viewed/sent");
  const total = summary.reportShares.reduce((sum, item) => sum + item.count, 0);
  const currentReports = dataset.reportVersions.filter((report) => report.status === "current").length;
  assert.equal(total, currentReports, "every current report must land in exactly one share bucket");
});

test("buildInsightsSummary: a dangling enrolment.curriculumVersionId is rejected, not silently served — matching progress.ts's own existing integrity check", () => {
  // getEnrolmentProgress (progress.ts) already throws on a dangling curriculumVersionId
  // system-wide (Student360, work-queue, dashboard all share this). buildInsightsSummary
  // reuses buildStudentProgressIndex rather than re-deriving progress, so it inherits the
  // same fail-closed behavior instead of quietly serving a summary built on bad data.
  const dataset = buildSeedDatabase();
  const malformed = {
    ...dataset,
    enrolments: [
      ...dataset.enrolments,
      { ...dataset.enrolments[0], id: "ENR-orphan", curriculumVersionId: "CV-does-not-exist", status: "in_progress" },
    ],
  };
  assert.throws(() => buildInsightsSummary(malformed, ALL_PERMISSIONS));
});

test("worker/insights-api.ts: handleInsights wraps a thrown projection error as a bounded 500, never a leaked stack trace", async () => {
  // The real repository write path (see the prior test) refuses to ever persist a dangling
  // enrolment.curriculumVersionId in the first place — domain-validation.ts's own referential
  // check rejects it at write time. So a request-time throw from buildInsightsSummary here can
  // only be exercised by making the repository read return already-malformed data (e.g. data
  // written before that write-time check existed) — verify the handler's own catch path directly.
  const { environment, privateKey, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/insights");
  const originalPrepare = environment.DB.prepare.bind(environment.DB);
  environment.DB.prepare = (sql) => {
    if (sql.includes("tuition360_enrolments")) throw new Error("simulated storage failure");
    return originalPrepare(sql);
  };
  const response = await handleInsights(request, environment, options);
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.deepEqual(Object.keys(body), ["error"]);
  assert.equal(body.error, "insights_failed");
});

test("buildInsightsSummary: curriculum grouping itself falls back to an explicit Unknown-curriculum bucket for a version with no matching definition row", () => {
  const dataset = buildSeedDatabase();
  const orphanDefinitionId = "CD-does-not-exist";
  const malformed = {
    ...dataset,
    curriculumVersions: [
      ...dataset.curriculumVersions,
      { ...dataset.curriculumVersions[0], id: "CV-orphan-definition", definitionId: orphanDefinitionId },
    ],
    enrolments: [
      ...dataset.enrolments,
      { ...dataset.enrolments[0], id: "ENR-orphan-definition", curriculumVersionId: "CV-orphan-definition", status: "in_progress" },
    ],
  };
  // This path does not touch progress.ts's per-enrolment curriculum lookup (that throws on a
  // missing *version*, tested above) — it exercises buildCurriculumInsights' own defensive
  // grouping for a version whose *definition* row is missing, a narrower and separate case.
  const summary = buildInsightsSummary(malformed, ALL_PERMISSIONS);
  const unknown = summary.curricula.find((curriculum) => curriculum.name === "Unknown curriculum");
  assert.ok(unknown, "a curriculum version referencing a missing definition must be grouped under an explicit Unknown curriculum bucket, not dropped or thrown");
});

test("buildInsightsSummary: an empty centre returns all-zero counts, not an error", () => {
  const summary = buildInsightsSummary(emptyDatabase(), ALL_PERMISSIONS);
  assert.equal(summary.totalStudents, 0);
  assert.equal(summary.activeEnrolments, 0);
  assert.equal(summary.historicalEnrolments, 0);
  assert.deepEqual(summary.curricula, []);
  assert.deepEqual(summary.reviewOutcomes, []);
  assert.deepEqual(summary.reportShares, []);
  assert.ok(summary.journeyStages.every((stage) => stage.count === 0));
});

test("buildInsightsSummary: deterministic — the same dataset and permissions always produce the same summary", () => {
  const dataset = buildSeedDatabase();
  const first = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  const second = buildInsightsSummary(dataset, ALL_PERMISSIONS);
  assert.deepEqual(first, second);
});
