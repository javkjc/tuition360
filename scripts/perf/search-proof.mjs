// N5 — GET /api/search performance baseline against the realistic
// 800-student dataset. Same harness as scripts/perf/insights-proof.mjs.
//
// Usage: node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs scripts/perf/search-proof.mjs [studentCount]

import { performance } from "node:perf_hooks";
import { buildLargeDataset } from "./dataset.mjs";
import { createMigratedDatabase, seedDatabase, withQueryCounter, compositeD1, buildAuthOptions, makeCaller, ALL_PERMISSIONS, BASE_ENVIRONMENT } from "./harness.mjs";
import { handleSearch } from "../../worker/search-api.ts";

const studentCount = Number(process.argv[2] ?? 800);

async function run(applicationD1, privateKey, options, path) {
  const { d1: countedD1, state } = withQueryCounter(applicationD1);
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(countedD1, ALL_PERMISSIONS) };
  const { request } = await makeCaller(privateKey, environment)("GET", path);
  const start = performance.now();
  const response = await handleSearch(request, environment, options);
  const ms = performance.now() - start;
  const bodyText = await response.clone().text();
  return { ms, status: response.status, queries: state.count, bytes: Buffer.byteLength(bodyText, "utf8"), bodyText };
}

async function main() {
  console.log(`Building synthetic dataset: ${studentCount} students...`);
  const dataset = buildLargeDataset({ studentCount });
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();

  console.log(`\nDataset seeded: ${dataset.students.length} students, ${dataset.guardians.length} guardians, ${dataset.curriculumDefinitions.length} curricula, ${dataset.reportVersions.length} report versions.\n`);

  for (const [label, path] of [
    ["Common-letter substring (broad match, exercises the per-group cap)", "/api/search?q=an"],
    ["Narrow match (a real student name prefix)", `/api/search?q=${encodeURIComponent(dataset.students[0].name.slice(0, 4))}`],
    ["No matches", "/api/search?q=zzz-no-match-zzz"],
    ["Wildcard-abuse attempt", "/api/search?q=%25%25%25%25"],
  ]) {
    const result = await run(applicationD1, privateKey, options, path);
    console.log(`${label}`);
    console.log(`  status=${result.status}  ms=${result.ms.toFixed(2)}  queries=${result.queries}  bytes=${result.bytes}`);
    if (result.status !== 200) console.log(`  body: ${result.bodyText.slice(0, 300)}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
