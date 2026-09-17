// N2 operational work queue — real HTTP + real (test) JWT + real migrated
// SQLite coverage for GET /api/work-queue, reusing the shared scripts/perf
// harness (the same pattern as tests/reviews-reports-lessons-pagination.test.mjs)
// instead of re-deriving fixtures. Complements tests/work-queue.test.mjs's
// service-level journeys with the parts only observable through the real
// route: authorization, per-permission item filtering, and pagination.

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import {
  BASE_ENVIRONMENT, ALL_PERMISSIONS,
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, makeCaller,
} from "../scripts/perf/harness.mjs";
import { handleWorkQueue } from "../worker/work-queue-api.ts";
import { handleT2Request } from "../worker/t2-api.ts";
import { handleCurriculumRequest } from "../worker/curriculum-api.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";

const TEACHER_PERMISSIONS = [
  "dashboard.read", "students.read", "screenings.read", "screenings.manage", "curricula.read",
  "enrolments.read", "enrolments.manage", "lessons.read", "lessons.manage", "take_home_notes.read",
  "take_home_notes.manage", "reviews.read", "reviews.manage", "reports.read", "reports.manage",
  "reports.publish", "parent_reports.manage",
]; // matches the TEACHER default role in application-manifest.ts — deliberately excludes curricula.manage

async function buildEnvironment({ permissions = ALL_PERMISSIONS, withDraftCurriculum = false } = {}) {
  const dataset = buildSeedDatabase();
  if (withDraftCurriculum) {
    const template = { id: "LT-http-draft-01", curriculumVersionId: "CV-http-draft", order: 1, title: "Lesson 1", overview: "", objectives: [], plannedActivities: [] };
    dataset.curriculumVersions = [...dataset.curriculumVersions, {
      ...dataset.curriculumVersions[0], id: "CV-http-draft", status: "draft", publishedAt: null, versionNumber: 42, midReviewLessonNumber: 1, lessonTemplateIds: [template.id],
    }];
    dataset.lessonTemplates = [...dataset.lessonTemplates, template];
  }
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, permissions) };
  return { dataset, applicationD1, database, privateKey, options, environment };
}

test("GET /api/work-queue: real HTTP + JWT + migrated SQLite returns the same classifications as the service-level projection", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/work-queue?limit=100");
  const response = await handleWorkQueue(request, environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();

  const stu0001Reviews = body.items.find((item) => item.studentId === "STU-0001" && item.category === "reviews");
  assert.ok(stu0001Reviews, "STU-0001 mid-review-ready item must come through the real HTTP path");

  const stu0002Decision = body.items.find((item) => item.studentId === "STU-0002" && item.category === "parent_decision");
  assert.ok(stu0002Decision, "STU-0002 awaiting-parent-decision item must come through the real HTTP path");

  const stu0004Delivery = body.items.find((item) => item.studentId === "STU-0004" && item.category === "lesson_delivery");
  assert.ok(stu0004Delivery, "STU-0004 start_curriculum item must come through the real HTTP path");

  assert.equal(body.items.some((item) => item.studentId === "STU-0003"), false, "a student with no screening at all must not appear");
});

test("GET /api/work-queue: unauthenticated request is rejected", async () => {
  const { environment, options } = await buildEnvironment();
  const request = new Request("https://tuition.example.invalid/api/work-queue");
  const response = await handleWorkQueue(request, environment, options);
  assert.ok([401, 403].includes(response.status), `expected an authentication/authorization failure, got ${response.status}`);
});

test("GET /api/work-queue: non-GET method is rejected", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/work-queue", {});
  const response = await handleWorkQueue(request, environment, options);
  assert.equal(response.status, 405);
});

test("GET /api/work-queue: server-side permission filtering hides items a teacher role cannot act on", async () => {
  const { privateKey, environment, options } = await buildEnvironment({ permissions: TEACHER_PERMISSIONS, withDraftCurriculum: true });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/work-queue?limit=100");
  const response = await handleWorkQueue(request, environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items.some((item) => item.requiredPermission === "curricula.manage"), false, "a role without curricula.manage must never receive a curriculum-publish item");
});

test("GET /api/work-queue: with full permissions, the draft curriculum item is present", async () => {
  const { privateKey, environment, options } = await buildEnvironment({ permissions: ALL_PERMISSIONS, withDraftCurriculum: true });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/work-queue?limit=100");
  const response = await handleWorkQueue(request, environment, options);
  const body = await response.json();
  assert.ok(body.items.some((item) => item.id === "curriculum:CV-http-draft"));
});

test("GET /api/work-queue: category filter narrows the server response", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/work-queue?category=reviews&limit=100");
  const response = await handleWorkQueue(request, environment, options);
  const body = await response.json();
  assert.ok(body.items.length > 0);
  assert.ok(body.items.every((item) => item.category === "reviews"));
});

test("GET /api/work-queue: pagination traverses the full item set exactly once with no duplicates or omissions", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request: fullRequest } = await caller("GET", "/api/work-queue?limit=100");
  const fullBody = await (await handleWorkQueue(fullRequest, environment, options)).json();
  const expectedIds = new Set(fullBody.items.map((item) => item.id));
  assert.ok(expectedIds.size >= 2, "expect at least two work items in the seeded dataset");

  const seen = new Set();
  let cursor = null;
  let pages = 0;
  for (;;) {
    const query = `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const { request } = await caller("GET", `/api/work-queue${query}`);
    const response = await handleWorkQueue(request, environment, options);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.items.length <= 1);
    for (const item of body.items) {
      assert.equal(seen.has(item.id), false, `item ${item.id} returned twice across traversal`);
      seen.add(item.id);
    }
    pages += 1;
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
    assert.ok(pages < 200, "pagination did not terminate — possible cursor loop");
  }
  assert.deepEqual(seen, expectedIds, "full single-item-page traversal must cover every item exactly once");
});

test("GET /api/work-queue: invalid cursor is rejected rather than silently restarting at page one", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/work-queue?cursor=not-valid-base64%00garbage");
  const response = await handleWorkQueue(request, environment, options);
  assert.equal(response.status, 400);
});

test("journey (real HTTP + JWT + migrated SQLite): completing a screening over the real route removes the screening item and surfaces a parent-decision item", async () => {
  const { applicationD1, environment, options, privateKey } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const setup = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);

  const beforeBody = await (await handleWorkQueue((await caller("GET", "/api/work-queue?limit=100")).request, environment, options)).json();
  assert.equal(beforeBody.items.some((item) => item.studentId === "STU-0003"), false);

  const screeningsRevisionBeforeStart = (await setup.readResource("screenings")).revision;
  const startResponse = await handleT2Request(
    (await caller("POST", "/api/screenings", { screening: { studentId: "STU-0003" }, expectedRevision: screeningsRevisionBeforeStart })).request,
    environment,
    options,
  );
  assert.equal(startResponse.status, 200, JSON.stringify(await startResponse.clone().json().catch(() => null)));
  const screening = (await startResponse.json()).payload.assessmentSessions.find((item) => item.studentId === "STU-0003" && item.status === "draft");
  assert.ok(screening, "the new screening must be in the response payload");

  const afterStartBody = await (await handleWorkQueue((await caller("GET", "/api/work-queue?limit=100")).request, environment, options)).json();
  assert.ok(afterStartBody.items.some((item) => item.studentId === "STU-0003" && item.category === "screening"), "a draft screening must surface a screening work item through the real route");

  const revisionsBeforeComplete = {
    screenings: (await setup.readResource("screenings")).revision,
    students: (await setup.readResource("students")).revision,
    enrolments: (await setup.readResource("enrolments")).revision,
    reports: (await setup.readResource("reports")).revision,
  };
  const completeResponse = await handleT2Request(
    (await caller("POST", `/api/screenings/${screening.id}/complete`, {
      screening: { scores: ["55", "65", "60", "62"], observations: "Cooperative session." },
      expectedRevision: revisionsBeforeComplete.screenings,
      expectedRevisions: { students: revisionsBeforeComplete.students, enrolments: revisionsBeforeComplete.enrolments, reports: revisionsBeforeComplete.reports },
    })).request,
    environment,
    options,
  );
  assert.equal(completeResponse.status, 200, JSON.stringify(await completeResponse.clone().json().catch(() => null)));

  const afterCompleteBody = await (await handleWorkQueue((await caller("GET", "/api/work-queue?limit=100")).request, environment, options)).json();
  assert.equal(afterCompleteBody.items.some((item) => item.studentId === "STU-0003" && item.category === "screening"), false, "screening item must disappear once completed, over the real route");
  assert.ok(afterCompleteBody.items.some((item) => item.studentId === "STU-0003" && item.category === "parent_decision"), "a parent-decision item must appear once the recommendation report is published, over the real route");
});

test("direct API access still rejects an unauthorised curriculum-publish request even though it is not surfaced in the caller's own work queue", async () => {
  const { environment, options, privateKey } = await buildEnvironment({ permissions: TEACHER_PERMISSIONS, withDraftCurriculum: true });
  const caller = makeCaller(privateKey, environment);
  const response = await handleCurriculumRequest(
    (await caller("POST", "/api/curricula/CV-http-draft/publish", {})).request,
    environment,
    ["CV-http-draft", "publish"],
    options,
  );
  assert.ok([401, 403].includes(response.status), `a teacher role without curricula.manage must be rejected server-side, got ${response.status}`);
});
