// N4 — GET /api/insights performance baseline against the realistic
// 800-student dataset. Same harness as scripts/perf/profile.mjs /
// l1-pagination-proof.mjs: real migrated SQLite, real repository write
// path, real HTTP route handler, real (test) JWT identity.
//
// Usage: node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs scripts/perf/insights-proof.mjs [studentCount]

import { performance } from "node:perf_hooks";
import { buildLargeDataset } from "./dataset.mjs";
import { createMigratedDatabase, seedDatabase, withQueryCounter, compositeD1, buildAuthOptions, makeCaller, ALL_PERMISSIONS, BASE_ENVIRONMENT } from "./harness.mjs";
import { handleInsights } from "../../worker/insights-api.ts";
import { handleWorkQueue } from "../../worker/work-queue-api.ts";

const studentCount = Number(process.argv[2] ?? 800);

async function main() {
  console.log(`Building synthetic dataset: ${studentCount} students...`);
  const dataset = buildLargeDataset({ studentCount });
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();

  console.log(`\nDataset seeded: ${dataset.students.length} students, ${dataset.enrolments.length} enrolments, ${dataset.reviews.length} reviews, ${dataset.reportVersions.length} report versions, ${dataset.reportShares.length} report shares.\n`);

  for (const [name, handler, path] of [
    ["GET /api/work-queue?limit=100 (existing N2 endpoint, same full-snapshot shape, for comparison)", handleWorkQueue, "/api/work-queue?limit=100"],
    ["GET /api/insights (NEW)", handleInsights, "/api/insights"],
  ]) {
    const { d1: countedD1, state } = withQueryCounter(applicationD1);
    const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(countedD1, ALL_PERMISSIONS) };
    const { request } = await makeCaller(privateKey, environment)("GET", path);
    const start = performance.now();
    const response = await handler(request, environment, options);
    const ms = performance.now() - start;
    const bodyText = await response.clone().text();
    console.log(`${name}`);
    console.log(`  status=${response.status}  ms=${ms.toFixed(2)}  queries=${state.count}  bytes=${Buffer.byteLength(bodyText, "utf8")}`);
    if (response.status !== 200) console.log(`  body: ${bodyText.slice(0, 500)}`);
  }

  // Repeat GET /api/insights 5x to check for latency stability (no unbounded growth per call).
  console.log("\nGET /api/insights repeated (stability check):");
  for (let i = 0; i < 5; i += 1) {
    const { d1: countedD1, state } = withQueryCounter(applicationD1);
    const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(countedD1, ALL_PERMISSIONS) };
    const { request } = await makeCaller(privateKey, environment)("GET", "/api/insights");
    const start = performance.now();
    const response = await handleInsights(request, environment, options);
    const ms = performance.now() - start;
    const bodyText = await response.clone().text();
    console.log(`  run ${i + 1}: status=${response.status}  ms=${ms.toFixed(2)}  queries=${state.count}  bytes=${Buffer.byteLength(bodyText, "utf8")}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
