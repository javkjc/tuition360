// S2 performance/load baseline runner.
//
// Usage: node --experimental-transform-types --loader ../../tests/typescript-module-loader.mjs scripts/perf/profile.mjs [studentCount]
// (run from repo root via the npm script / documented command in the S2 report)
//
// Builds a deterministic, non-uniform synthetic dataset, seeds a real
// migrated local SQLite DB through the real repository write path, then
// issues real HTTP requests through the real worker route handlers (JWT
// auth, full route dispatch) to measure baseline latency, SQL query counts,
// and payload sizes — see the accompanying report for full analysis.

import { performance } from "node:perf_hooks";
import { buildLargeDataset } from "./dataset.mjs";
import {
  createMigratedDatabase, seedDatabase, withQueryCounter, compositeD1,
  buildAuthOptions, makeCaller, ALL_PERMISSIONS, BASE_ENVIRONMENT,
} from "./harness.mjs";

import { handleResourceRequest } from "../../worker/resource-api.ts";
import { handleT1Request } from "../../worker/t1-api.ts";
import { handleT2Request } from "../../worker/t2-api.ts";
import { handleLessonRequest } from "../../worker/lesson-api.ts";
import { handleReviewRequest } from "../../worker/review-api.ts";
import { handleShareRequest } from "../../worker/share-api.ts";
import { handleCurriculumRequest } from "../../worker/curriculum-api.ts";
import { handleProgressRequest } from "../../worker/progress-api.ts";
import { TUITION360_RESOURCES } from "../../app/data/api-contract.ts";

function resourceFromPath(pathname) {
  const segment = pathname.startsWith("/api/") ? pathname.slice(5) : "";
  return TUITION360_RESOURCES.find((resource) => resource === segment) ?? null;
}

function progressTarget(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length !== 4 || segments[0] !== "api" || segments[3] !== "progress" || !segments[2]) return null;
  if (segments[1] === "students" || segments[1] === "enrolments") {
    return { resource: segments[1] === "students" ? "student" : "enrolment", recordId: segments[2] };
  }
  return null;
}

async function dispatch(request, environment, options) {
  const url = new URL(request.url);
  const progress = progressTarget(url.pathname);
  if (progress) return handleProgressRequest(request, environment, progress.resource, progress.recordId, options);
  if (url.pathname === "/api/lessons" || url.pathname.startsWith("/api/lessons/")) {
    const suffix = url.pathname.slice("/api/lessons".length).split("/").filter(Boolean);
    return handleLessonRequest(request, environment, suffix, options);
  }
  if (url.pathname === "/api/reviews" || url.pathname.startsWith("/api/reviews/")) {
    const suffix = url.pathname.slice("/api/reviews".length).split("/").filter(Boolean);
    return handleReviewRequest(request, environment, suffix, options);
  }
  if (url.pathname.startsWith("/api/reports/")) {
    const suffix = url.pathname.slice("/api/reports/".length).split("/").filter(Boolean);
    const response = await handleShareRequest(request, environment, suffix, options);
    if (response) return response;
  }
  if (url.pathname === "/api/curricula" || url.pathname.startsWith("/api/curricula/")) {
    const suffix = url.pathname.slice("/api/curricula".length).split("/").filter(Boolean);
    const response = await handleCurriculumRequest(request, environment, suffix, options);
    if (response) return response;
  }
  const t2 = await handleT2Request(request, environment, options);
  if (t2) return t2;
  const t1 = await handleT1Request(request, environment, options);
  if (t1) return t1;
  const resource = resourceFromPath(url.pathname);
  return resource === null ? null : handleResourceRequest(request, environment, resource);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function stats(durations) {
  const sorted = [...durations].sort((a, b) => a - b);
  return {
    n: sorted.length,
    median: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

function fmt(ms) { return `${ms.toFixed(2)}ms`; }

async function measureRoute(label, call, method, path, body, { counter, iterations = 20 }) {
  const durations = [];
  let queryCount = null;
  let payloadBytes = null;
  let status = null;
  for (let i = 0; i < iterations; i += 1) {
    counter.count = 0;
    const { request, environment } = await call(method, path, body);
    const start = performance.now();
    const response = await dispatch(request, environment, {});
    const end = performance.now();
    durations.push(end - start);
    if (i === 0) {
      status = response ? response.status : null;
      const text = response ? await response.clone().text() : "";
      payloadBytes = Buffer.byteLength(text, "utf8");
      queryCount = counter.count;
    }
  }
  const s = stats(durations);
  console.log(
    `${label.padEnd(34)} status=${status}  n=${s.n}  median=${fmt(s.median)}  p95=${fmt(s.p95)}  p99=${fmt(s.p99)}  queries=${queryCount}  payload=${(payloadBytes / 1024).toFixed(1)}KB`,
  );
  return { label, status, stats: s, queryCount, payloadBytes };
}

async function measureConcurrency(label, call, method, pathBuilder, concurrencies) {
  for (const n of concurrencies) {
    const durations = [];
    const start = performance.now();
    await Promise.all(Array.from({ length: n }, async (_, i) => {
      const { request, environment } = await call(method, pathBuilder(i));
      const t0 = performance.now();
      const response = await dispatch(request, environment, {});
      durations.push(performance.now() - t0);
      if (response && response.status >= 400) throw new Error(`${label} concurrency=${n} request ${i} failed: ${response.status}`);
    }));
    const wall = performance.now() - start;
    const s = stats(durations);
    console.log(`${label.padEnd(28)} concurrency=${String(n).padEnd(3)} wall=${fmt(wall)}  median=${fmt(s.median)}  p95=${fmt(s.p95)}  max=${fmt(s.max)}`);
  }
}

async function main() {
  const studentCount = Number(process.argv[2] ?? 700);
  const seed = Number(process.argv[3] ?? 42);
  console.log(`\n=== S2 performance baseline: ${studentCount} students, seed=${seed} ===\n`);

  const dataset = buildLargeDataset({ studentCount, seed });
  const counts = Object.fromEntries(Object.entries(dataset).map(([k, v]) => [k, Array.isArray(v) ? v.length : 1]));
  console.log("Dataset shape:", JSON.stringify(counts, null, 2));

  const database = await createMigratedDatabase();
  const seedStart = performance.now();
  const d1 = await seedDatabase(database, dataset);
  console.log(`\nSeed time: ${fmt(performance.now() - seedStart)}\n`);

  console.log("PRAGMA foreign_key_check:", database.prepare("PRAGMA foreign_key_check").all().length === 0 ? "OK (no violations)" : "VIOLATIONS FOUND");
  console.log("PRAGMA integrity_check:", database.prepare("PRAGMA integrity_check").get().integrity_check);

  const { d1: counted, state: counter } = withQueryCounter(d1);
  // buildAuthOptions() also monkeypatches global fetch to answer the Cloudflare
  // Access JWKS endpoint with our test keypair — see harness.mjs for why every
  // handler (options-taking or not) can then verify the same real signed JWT.
  const { privateKey } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(counted, ALL_PERMISSIONS) };
  const call = makeCaller(privateKey, environment);
  async function dispatchWithAuth(request, environment) { return dispatch(request, environment, {}); }

  // Pick real ids out of the seeded dataset to hit realistic detail routes.
  const midStudent = dataset.students[Math.floor(dataset.students.length / 2)];
  const busyStudent = [...dataset.students].sort((a, b) =>
    dataset.enrolments.filter((e) => e.studentId === b.id).length - dataset.enrolments.filter((e) => e.studentId === a.id).length,
  )[0];
  const sampleEnrolment = dataset.enrolments.find((e) => e.studentId === busyStudent.id);
  const sampleLesson = dataset.lessonSessions.find((l) => l.enrolmentId === sampleEnrolment?.id);
  const sampleScreening = dataset.assessmentSessions.find((s) => s.studentId === midStudent.id && s.kind === "screening");
  const sampleReview = dataset.reviews.find((r) => r.status === "completed");

  async function measure(label, method, path, body) {
    return measureRoute(label, call, method, path, body, { counter, iterations: 20 });
  }

  console.log("\n--- BASELINE: single-request latency / query-count / payload size ---\n");
  const results = [];
  results.push(await measure("GET /api/dashboard", "GET", "/api/dashboard"));
  results.push(await measure("GET /api/students (list)", "GET", "/api/students"));
  results.push(await measure(`GET /api/students/:id (Student360)`, "GET", `/api/students/${midStudent.id}`));
  results.push(await measure(`GET /api/students/:id/progress`, "GET", `/api/students/${midStudent.id}/progress`));
  // Note: there is no dedicated GET /api/curricula/:id — curriculum "detail" is served
  // entirely out of the curricula resource list payload (small, bounded content set).
  results.push(await measure("GET /api/curricula (list)", "GET", "/api/curricula"));
  results.push(await measure("GET /api/enrolments (list)", "GET", "/api/enrolments"));
  results.push(await measure(`GET /api/enrolments/:id`, "GET", `/api/enrolments/${sampleEnrolment.id}`));
  results.push(await measure(`GET /api/enrolments/:id/progress`, "GET", `/api/enrolments/${sampleEnrolment.id}/progress`));
  results.push(await measure("GET /api/screenings (list)", "GET", "/api/screenings"));
  results.push(await measure(`GET /api/screenings/:id`, "GET", `/api/screenings/${sampleScreening.id}`));
  results.push(await measure("GET /api/lessons (list, all)", "GET", "/api/lessons"));
  results.push(await measure(`GET /api/lessons?enrolmentId= (scoped)`, "GET", `/api/lessons?enrolmentId=${sampleEnrolment.id}`));
  results.push(await measure(`GET /api/lessons/:id`, "GET", `/api/lessons/${sampleLesson.id}`));
  results.push(await measure("GET /api/reviews (list)", "GET", "/api/reviews"));
  results.push(await measure(`GET /api/reviews/:id`, "GET", `/api/reviews/${sampleReview.id}`));
  results.push(await measure("GET /api/reports (list, incl. shares)", "GET", "/api/reports"));

  console.log("\n--- CONCURRENCY: reads (10 / 25 / 50 simultaneous) ---\n");
  await measureConcurrency("GET /api/dashboard", call, "GET", () => "/api/dashboard", [10, 25, 50]);
  await measureConcurrency("GET /api/students", call, "GET", () => "/api/students", [10, 25, 50]);
  await measureConcurrency("GET /api/students/:id", call, "GET", () => `/api/students/${midStudent.id}`, [10, 25, 50]);

  console.log("\n--- MEMORY: repeated requests to a hot route (GET /api/dashboard) ---\n");
  if (global.gc) global.gc();
  const memSamples = [];
  for (let i = 0; i < 800; i += 1) {
    const { request } = await call("GET", "/api/dashboard");
    await dispatchWithAuth(request, environment);
    if (i % 100 === 0) memSamples.push({ i, heapUsedMB: process.memoryUsage().heapUsed / 1024 / 1024 });
  }
  for (const sample of memSamples) console.log(`  after ${String(sample.i).padStart(4)} requests: heapUsed=${sample.heapUsedMB.toFixed(1)}MB`);

  console.log("\n=== done ===\n");
  return { results, database };
}

main().then(({ database }) => { database.close(); process.exit(0); }).catch((error) => { console.error(error); process.exit(1); });
