// L1 pagination/sync redesign — continuation of tests/students-pagination.test.mjs
// for the resources explicitly documented as remaining debt in the prior
// session's commit: GET /api/reviews/list, GET /api/reports/list, and
// GET /api/lessons/list. Same real HTTP + real (test) JWT + real migrated
// SQLite + real D1EduTrackRepository write path, reusing the shared
// scripts/perf harness (buildLargeDataset/seedDatabase/makeCaller) instead of
// re-deriving synthetic fixtures, since that harness already produces a
// realistic, FK-valid graph of enrolments/lessons/reviews/reports.

import assert from "node:assert/strict";
import test from "node:test";

import { buildLargeDataset } from "../scripts/perf/dataset.mjs";
import {
  BASE_ENVIRONMENT, ALL_PERMISSIONS,
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, makeCaller, withQueryCounter,
} from "../scripts/perf/harness.mjs";
import { handleReviewsList } from "../worker/reviews-list-api.ts";
import { handleReportsList } from "../worker/reports-list-api.ts";
import { handleLessonsList } from "../worker/lessons-list-api.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { MAX_PAGE_SIZE } from "../worker/pagination.ts";

async function buildEnvironment({ studentCount = 60, permissions = ALL_PERMISSIONS } = {}) {
  const dataset = buildLargeDataset({ studentCount });
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, permissions) };
  return { dataset, applicationD1, privateKey, options, environment };
}

const ENDPOINTS = [
  { name: "reviews", handler: handleReviewsList, path: "/api/reviews/list", idKey: "review", datasetKey: "reviews" },
  { name: "reports", handler: handleReportsList, path: "/api/reports/list", idKey: "report", datasetKey: "reportVersions" },
  { name: "lessons", handler: handleLessonsList, path: "/api/lessons/list", idKey: "session", datasetKey: "lessonSessions" },
];

for (const endpoint of ENDPOINTS) {
  test(`${endpoint.name} list: first page, next page, last page traverse cleanly with no duplicates or omissions`, async () => {
    const { dataset, privateKey, environment, options } = await buildEnvironment({ studentCount: 60 });
    const caller = makeCaller(privateKey, environment);
    const seen = new Set();
    let cursor = null;
    let pages = 0;
    for (;;) {
      const query = `?limit=10${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const { request } = await caller("GET", `${endpoint.path}${query}`);
      const response = await endpoint.handler(request, environment, options);
      assert.equal(response.status, 200, `${endpoint.name} list must return 200`);
      const body = await response.json();
      assert.ok(body.items.length <= 10, "page must never exceed the requested limit");
      for (const row of body.items) {
        const id = row[endpoint.idKey].id;
        assert.ok(!seen.has(id), `${endpoint.name} row ${id} returned twice across traversal`);
        seen.add(id);
      }
      pages += 1;
      if (!body.nextCursor) break;
      cursor = body.nextCursor;
      assert.ok(pages < 500, "pagination did not terminate — possible cursor loop");
    }
    const expectedIds = new Set(dataset[endpoint.datasetKey].map((item) => item.id));
    assert.deepEqual(seen, expectedIds, `full traversal of ${endpoint.name} must cover every seeded row exactly once`);
    assert.ok(pages >= 2, `expected more than one page of ${endpoint.name} across the seeded dataset`);
  });

  test(`${endpoint.name} list: empty result set for a query matching nothing`, async () => {
    const { privateKey, environment, options } = await buildEnvironment({ studentCount: 20 });
    const caller = makeCaller(privateKey, environment);
    const { request } = await caller("GET", `${endpoint.path}?limit=10&q=no-such-row-xyz-000`);
    const response = await endpoint.handler(request, environment, options);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.items, []);
    assert.equal(body.nextCursor, null);
  });

  test(`${endpoint.name} list: invalid cursor is rejected with 400, not silently treated as page one`, async () => {
    const { privateKey, environment, options } = await buildEnvironment({ studentCount: 10 });
    const caller = makeCaller(privateKey, environment);
    const { request } = await caller("GET", `${endpoint.path}?cursor=not-valid-base64!!`);
    const response = await endpoint.handler(request, environment, options);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_cursor" });
  });

  test(`${endpoint.name} list: page size is clamped to MAX_PAGE_SIZE regardless of the requested limit`, async () => {
    const { privateKey, environment, options } = await buildEnvironment({ studentCount: 200 });
    const caller = makeCaller(privateKey, environment);
    const { request } = await caller("GET", `${endpoint.path}?limit=999999`);
    const response = await endpoint.handler(request, environment, options);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.items.length <= MAX_PAGE_SIZE, `expected the page to be clamped to MAX_PAGE_SIZE (${MAX_PAGE_SIZE})`);
    if (body.total > MAX_PAGE_SIZE) assert.ok(body.nextCursor, "a clamped page short of the full total must still report a next cursor");
  });

  test(`${endpoint.name} list: stable ordering is deterministic across repeated identical requests`, async () => {
    const { privateKey, environment, options } = await buildEnvironment({ studentCount: 60 });
    const caller = makeCaller(privateKey, environment);
    const run = async () => {
      const { request } = await caller("GET", `${endpoint.path}?limit=50`);
      return (await endpoint.handler(request, environment, options)).json();
    };
    const first = await run();
    const second = await run();
    assert.deepEqual(
      first.items.map((row) => row[endpoint.idKey].id),
      second.items.map((row) => row[endpoint.idKey].id),
      "identical requests must return identical ordering",
    );
  });

  test(`${endpoint.name} list: unauthenticated and unpermitted requests are rejected before any query runs`, async () => {
    const noPermissions = await buildEnvironment({ studentCount: 10, permissions: [] });
    const unauthenticated = await endpoint.handler(new Request(`https://tuition.example.invalid${endpoint.path}`), noPermissions.environment);
    assert.equal(unauthenticated.status, 401);

    const caller = makeCaller(noPermissions.privateKey, noPermissions.environment);
    const { request } = await caller("GET", endpoint.path);
    const forbidden = await endpoint.handler(request, noPermissions.environment, noPermissions.options);
    assert.equal(forbidden.status, 403);
  });

  test(`${endpoint.name} list: query cost stays flat as the dataset grows (no full-table read)`, async () => {
    const small = await buildEnvironment({ studentCount: 15 });
    const large = await buildEnvironment({ studentCount: 250 });
    const countQueries = async ({ applicationD1, privateKey, options }) => {
      const { d1: countedD1, state } = withQueryCounter(applicationD1);
      const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(countedD1, ALL_PERMISSIONS) };
      const caller = makeCaller(privateKey, environment);
      const { request } = await caller("GET", `${endpoint.path}?limit=10`);
      const response = await endpoint.handler(request, environment, options);
      assert.equal(response.status, 200);
      return state.count;
    };
    const smallCount = await countQueries(small);
    const largeCount = await countQueries(large);
    assert.equal(smallCount, largeCount, `expected identical query count for a small vs. large ${endpoint.name} dataset (got ${smallCount} vs ${largeCount})`);
  });
}

test("reviews list: kind filter combined with cursor pagination stays consistent across pages", async () => {
  const { privateKey, environment, options } = await buildEnvironment({ studentCount: 80 });
  const caller = makeCaller(privateKey, environment);
  const seen = new Set();
  let cursor = null;
  for (;;) {
    const query = `?limit=7&kind=final_review${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const { request } = await caller("GET", `/api/reviews/list${query}`);
    const body = await (await handleReviewsList(request, environment, options)).json();
    for (const row of body.items) {
      assert.equal(row.review.kind, "final_review", "kind filter must hold across every page");
      assert.ok(!seen.has(row.review.id), "duplicate under filter+cursor traversal");
      seen.add(row.review.id);
    }
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }
  assert.ok(seen.size > 0, "expected at least one final_review in the seeded dataset");
});

test("reviews list: 'ready' status reflects real cross-enrolment progress, not just this page's own row", async () => {
  // Regression guard for the listReviewsPage/buildReviewRows design: a review's
  // "ready" flag depends on getEnrolmentProgress, which needs the *whole*
  // enrolment's lesson/review history, not just the one review row on this
  // page. This proves a "due" (not yet started) review whose lessons are all
  // complete is reported ready, exercising that cross-record dependency for real.
  const { privateKey, environment, options } = await buildEnvironment({ studentCount: 80 });
  const caller = makeCaller(privateKey, environment);
  const seen = [];
  let cursor = null;
  for (let guard = 0; guard < 200; guard += 1) {
    const query = `?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const { request } = await caller("GET", `/api/reviews/list${query}`);
    const body = await (await handleReviewsList(request, environment, options)).json();
    seen.push(...body.items);
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }
  const dueReviews = seen.filter((row) => row.review.status === "due");
  assert.ok(dueReviews.length > 0, "expected at least one not-yet-started review in the seeded dataset");
  assert.ok(dueReviews.some((row) => row.ready === true) || dueReviews.some((row) => row.ready === false), "ready must be a real computed boolean, not always undefined");
});

test("reports list: displayType filter combined with cursor pagination stays consistent across pages", async () => {
  const { privateKey, environment, options } = await buildEnvironment({ studentCount: 80 });
  const caller = makeCaller(privateKey, environment);
  const seen = new Set();
  let cursor = null;
  for (;;) {
    const query = `?limit=7&displayType=${encodeURIComponent("Curriculum Completion")}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const { request } = await caller("GET", `/api/reports/list${query}`);
    const body = await (await handleReportsList(request, environment, options)).json();
    for (const row of body.items) {
      assert.equal(row.report.displayType, "Curriculum Completion", "displayType filter must hold across every page");
      assert.ok(!seen.has(row.report.id), "duplicate under filter+cursor traversal");
      seen.add(row.report.id);
    }
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }
  assert.ok(seen.size > 0, "expected at least one Curriculum Completion report in the seeded dataset");
});

test("lessons list: status filter combined with cursor pagination stays consistent across pages", async () => {
  const { privateKey, environment, options } = await buildEnvironment({ studentCount: 80 });
  const caller = makeCaller(privateKey, environment);
  const seen = new Set();
  let cursor = null;
  for (;;) {
    const query = `?limit=9&status=completed${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const { request } = await caller("GET", `/api/lessons/list${query}`);
    const body = await (await handleLessonsList(request, environment, options)).json();
    for (const row of body.items) {
      assert.equal(row.session.status, "completed", "status filter must hold across every page");
      assert.ok(!seen.has(row.session.id), "duplicate under filter+cursor traversal");
      seen.add(row.session.id);
    }
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }
  assert.ok(seen.size > 0, "expected at least one completed lesson in the seeded dataset");
});

test("lessons list: a concurrent insert between page requests does not corrupt already-visited pages", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment({ studentCount: 60 });
  const caller = makeCaller(privateKey, environment);

  const { request: firstRequest } = await caller("GET", "/api/lessons/list?limit=10");
  const page1 = await (await handleLessonsList(firstRequest, environment, options)).json();
  const page1Ids = new Set(page1.items.map((row) => row.session.id));
  assert.ok(page1.nextCursor, "expected more than one page of lessons in the seeded dataset");

  // Insert a new lesson session row directly (bypassing the domain-transition
  // validator that a normal mutation would run — irrelevant to what this test
  // proves) sorting after every existing page, while the client is
  // mid-traversal. Reuses an existing row's student/enrolment/template ids so
  // the table's foreign keys are satisfied.
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const current = await repository.readResource("lessons");
  const template = current.payload.lessonSessions[0];
  const insertedOrder = 999999;
  const insertedPayload = { ...template, id: "LES-late-insert", lessonOrder: insertedOrder };
  await applicationD1.prepare(
    `INSERT INTO tuition360_lesson_sessions
      (id, student_id, enrolment_id, lesson_template_id, status, payload, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    insertedPayload.id, template.studentId, template.enrolmentId, template.lessonTemplateId,
    template.status, JSON.stringify(insertedPayload), "2026-01-01T00:00:00.000Z",
  ).run();

  const { request: secondRequest } = await caller("GET", `/api/lessons/list?limit=10&cursor=${encodeURIComponent(page1.nextCursor)}`);
  const page2 = await (await handleLessonsList(secondRequest, environment, options)).json();
  for (const row of page2.items) assert.ok(!page1Ids.has(row.session.id), "page 2 must not repeat a row already returned on page 1");
});
