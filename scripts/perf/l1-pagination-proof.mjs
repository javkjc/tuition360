// L1 pagination/sync redesign — before/after performance proof for the
// Students, Reviews, Reports, and Lessons lists (all four paginated as of
// this session) plus the already-bounded Activity/dashboard feed for
// comparison. Lessons is the highest-growth remaining resource this session
// addressed — one row per lesson per enrolment, every week, forever.
//
// Real migrated SQLite + real repository write path + real HTTP route
// handlers + real (test) JWT identity — same harness as scripts/perf/profile.mjs.
//
// Usage: node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs scripts/perf/l1-pagination-proof.mjs [studentCount]

import { performance } from "node:perf_hooks";
import { buildLargeDataset } from "./dataset.mjs";
import { createMigratedDatabase, seedDatabase, withQueryCounter, compositeD1, buildAuthOptions, makeCaller, ALL_PERMISSIONS, BASE_ENVIRONMENT } from "./harness.mjs";
import { handleResourceRequest } from "../../worker/resource-api.ts";
import { handleStudentsList } from "../../worker/students-list-api.ts";
import { handleReviewsList } from "../../worker/reviews-list-api.ts";
import { handleReportsList } from "../../worker/reports-list-api.ts";
import { handleLessonsList } from "../../worker/lessons-list-api.ts";

const studentCount = Number(process.argv[2] ?? 800);

async function timedRun(label, fn) {
  const start = performance.now();
  const result = await fn();
  const ms = performance.now() - start;
  return { label, ms, result };
}

async function measure({ name, applicationD1, options, caller, run }) {
  const { d1: countedD1, state } = withQueryCounter(applicationD1);
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(countedD1, ALL_PERMISSIONS) };
  const { request } = await caller(environment);
  const timing = await timedRun(name, async () => run(request, environment, options));
  const response = timing.result;
  const bodyText = await response.clone().text();
  return {
    name,
    status: response.status,
    ms: Number(timing.ms.toFixed(2)),
    queryCount: state.count,
    responseBytes: Buffer.byteLength(bodyText, "utf8"),
    itemCount: (() => {
      try {
        const parsed = JSON.parse(bodyText);
        if (Array.isArray(parsed.items)) return parsed.items.length;
        if (parsed.payload?.students) return parsed.payload.students.length;
        if (parsed.payload?.reviews) return parsed.payload.reviews.length;
        if (parsed.payload?.reportVersions) return parsed.payload.reportVersions.length;
        if (parsed.payload?.lessonSessions) return parsed.payload.lessonSessions.length;
        if (parsed.payload?.activityRecords) return parsed.payload.activityRecords.length;
        return null;
      } catch {
        return null;
      }
    })(),
  };
}

function formatRow(row) {
  return `  ${row.name.padEnd(42)} status=${row.status}  ms=${String(row.ms).padStart(8)}  queries=${String(row.queryCount).padStart(4)}  bytes=${String(row.responseBytes).padStart(9)}  items=${row.itemCount}`;
}

async function main() {
  console.log(`Building synthetic dataset: ${studentCount} students...`);
  const dataset = buildLargeDataset({ studentCount });
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();

  console.log(`\nDataset seeded: ${dataset.students.length} students, ${dataset.reviews.length} reviews, ${dataset.reportVersions.length} report versions, ${dataset.lessonSessions.length} lesson sessions, ${dataset.activityRecords.length} activity records.\n`);

  const results = [];

  // --- Students: BEFORE (full snapshot, what StudentsView used to fetch) vs AFTER (paginated) ---
  results.push(await measure({
    name: "GET /api/students (full snapshot — still used for hydrate/cross-reference)",
    applicationD1, options,
    caller: async (environment) => makeCaller(privateKey, environment)("GET", "/api/students"),
    run: (request, environment) => handleResourceRequest(request, environment, "students"),
  }));
  results.push(await measure({
    name: "GET /api/students/list?limit=25 (NEW — StudentsView's actual fetch)",
    applicationD1, options,
    caller: async (environment) => makeCaller(privateKey, environment)("GET", "/api/students/list?limit=25"),
    run: (request, environment, opts) => handleStudentsList(request, environment, opts),
  }));

  // --- Reviews/Reports/Lessons: BEFORE (full snapshot) vs AFTER (paginated) — this session ---
  const listHandlers = { reviews: handleReviewsList, reports: handleReportsList, lessons: handleLessonsList };
  const beforeAfterPairs = [["students"]];
  for (const resource of ["reviews", "reports", "lessons"]) {
    results.push(await measure({
      name: `GET /api/${resource} (full snapshot — was StudentsView/ReviewsView/etc.'s only fetch before this session)`,
      applicationD1, options,
      caller: async (environment) => makeCaller(privateKey, environment)("GET", `/api/${resource}`),
      run: (request, environment) => handleResourceRequest(request, environment, resource),
    }));
    results.push(await measure({
      name: `GET /api/${resource}/list?limit=25 (NEW — the view's actual fetch now)`,
      applicationD1, options,
      caller: async (environment) => makeCaller(privateKey, environment)("GET", `/api/${resource}/list?limit=25`),
      run: (request, environment, opts) => listHandlers[resource](request, environment, opts),
    }));
    beforeAfterPairs.push([resource]);
  }
  results.push(await measure({
    name: "GET /api/dashboard (activity feed — already bounded, prior session)",
    applicationD1, options,
    caller: async (environment) => makeCaller(privateKey, environment)("GET", "/api/dashboard"),
    run: (request, environment) => handleResourceRequest(request, environment, "dashboard"),
  }));

  console.log(`Results (studentCount=${studentCount}):\n`);
  for (const row of results) console.log(formatRow(row));

  console.log("\nList-view improvements (full snapshot -> paginated):");
  let cursor = 0;
  for (const [label] of beforeAfterPairs) {
    const before = results[cursor];
    const after = results[cursor + 1];
    cursor += 2;
    console.log(`  ${label}:`);
    console.log(`    response size: ${before.responseBytes} -> ${after.responseBytes} bytes (${((1 - after.responseBytes / before.responseBytes) * 100).toFixed(1)}% smaller)`);
    console.log(`    items returned: ${before.itemCount} -> ${after.itemCount}`);
    console.log(`    latency: ${before.ms}ms -> ${after.ms}ms`);
    console.log(`    query count: ${before.queryCount} -> ${after.queryCount}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
