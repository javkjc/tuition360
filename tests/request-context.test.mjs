// Z6 — request/audit context consolidation tests.
// Covers: request-id stability within one request, distinct ids across
// requests, route-class never leaking a path-embedded credential (the
// concrete bug this session found: /api/parent/report/<token> was being
// logged as a raw pathname), and that concurrent requests never leak
// context into each other.

import assert from "node:assert/strict";
import test from "node:test";

import { requestIdFor, mintRequestId, routeClassOf, buildRequestContext, elapsedMs, REQUEST_ID_HEADER } from "../worker/request-context.ts";
import { logApiRequest } from "../worker/request-observability.ts";
import { authorizeTuition360Request } from "../worker/integration/access-control/route-guard.ts";
import {
  BASE_ENVIRONMENT, ALL_PERMISSIONS,
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, makeCaller,
} from "../scripts/perf/harness.mjs";
import { buildSeedDatabase } from "../app/data/seed.ts";

test("requestIdFor reuses the X-Request-Id header when present, rather than minting a new one", () => {
  const request = new Request("https://tuition.example.invalid/api/students/list", { headers: { [REQUEST_ID_HEADER]: "request-fixed-123" } });
  assert.equal(requestIdFor(request), "request-fixed-123");
  assert.equal(requestIdFor(request), "request-fixed-123", "stable across repeated calls for the same request");
});

test("requestIdFor mints a fresh id for a request with no X-Request-Id header, and two such requests never collide", () => {
  const first = requestIdFor(new Request("https://tuition.example.invalid/api/students/list"));
  const second = requestIdFor(new Request("https://tuition.example.invalid/api/students/list"));
  assert.notEqual(first, second);
  assert.match(first, /^request-/);
});

test("mintRequestId produces distinct ids across calls", () => {
  const ids = new Set(Array.from({ length: 20 }, () => mintRequestId()));
  assert.equal(ids.size, 20);
});

test("routeClassOf collapses a path-embedded credential (a share/report token) to :param, never logging it verbatim", () => {
  const token = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6";
  assert.equal(routeClassOf(`/api/parent/report/${token}`), "/api/parent/report/:param");
  assert.equal(routeClassOf(`/api/reports/RV-0001/shares/${token}`), "/api/reports/:param/shares/:param");
});

test("routeClassOf keeps known static route words but collapses ids", () => {
  assert.equal(routeClassOf("/api/students/list"), "/api/students/list");
  assert.equal(routeClassOf("/api/students/STU-0001"), "/api/students/:param");
  assert.equal(routeClassOf("/api/curricula/CV-fcp-a-v3/lessons/reorder"), "/api/curricula/:param/lessons/reorder");
});

test("logApiRequest never logs the raw parent-report path (which embeds a bearer token), only its route class", () => {
  const token = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
  const request = new Request(`https://tuition.example.invalid/api/parent/report/${token}`);
  const response = Response.json({ ok: true });
  const lines = [];
  const sink = { info: (message) => lines.push(message), warn: (message) => lines.push(message), error: (message) => lines.push(message) };
  logApiRequest(request, response, "request-test-1", 5, sink);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(token), "the raw token must never appear in the log line");
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.route, "/api/parent/report/:param");
});

test("buildRequestContext/elapsedMs: a context built at t0 reports elapsed time relative to its own startedAt, not a shared clock", () => {
  const request = new Request("https://tuition.example.invalid/api/students/list");
  const context = buildRequestContext(request, "request-a", 1000);
  assert.equal(context.requestId, "request-a");
  assert.equal(context.method, "GET");
  assert.equal(context.routeClass, "/api/students/list");
  assert.equal(elapsedMs(context, 1250), 250);
});

// ---------------------------------------------------------------------------
// Concurrency: two requests handled "at the same time" never leak each
// other's request id through the shared authorization path.
// ---------------------------------------------------------------------------

test("concurrent requests through authorizeTuition360Request each keep their own request id — no cross-request leakage", async () => {
  const dataset = buildSeedDatabase();
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, ALL_PERMISSIONS) };
  const caller = makeCaller(privateKey, environment);

  const idA = "request-concurrent-a";
  const idB = "request-concurrent-b";
  const { request: requestA } = await caller("GET", "/api/students/list");
  const { request: requestB } = await caller("GET", "/api/students/list");
  const taggedA = new Request(requestA, { headers: new Headers([...requestA.headers, [REQUEST_ID_HEADER, idA]]) });
  const taggedB = new Request(requestB, { headers: new Headers([...requestB.headers, [REQUEST_ID_HEADER, idB]]) });

  const [resultA, resultB] = await Promise.all([
    authorizeTuition360Request(taggedA, environment, "students.read", options),
    authorizeTuition360Request(taggedB, environment, "students.read", options),
  ]);
  assert.ok(!(resultA instanceof Response));
  assert.ok(!(resultB instanceof Response));
  assert.equal(resultA.requestId, idA);
  assert.equal(resultB.requestId, idB);
});
