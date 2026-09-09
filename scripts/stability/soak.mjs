// S3.1 / S3.6 / S3.7 — repeated golden journey soak test against one shared,
// real migrated SQLite DB (real HTTP + JWT throughout, no MemoryStorageAdapter
// as sole proof). Watches for state contamination, duplicate ids, latency
// drift, and memory growth. Runs PRAGMA integrity/foreign-key checks
// periodically.
//
// Usage: node --experimental-transform-types --loader ../../tests/typescript-module-loader.mjs scripts/stability/soak.mjs [iterations]

import { performance } from "node:perf_hooks";
import { buildLargeDataset } from "../perf/dataset.mjs";
import {
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, identityToken, d1Adapter, ALL_PERMISSIONS, BASE_ENVIRONMENT,
} from "../perf/harness.mjs";
import { runGoldenJourney } from "./journey-runner.mjs";

const ITERATIONS = Number(process.argv[2] ?? 60);

function pragma(database, sql) {
  return database.prepare(sql).all();
}

function checkHealth(database, label) {
  const fk = pragma(database, "PRAGMA foreign_key_check;");
  const integrity = pragma(database, "PRAGMA integrity_check;");
  const integrityOk = integrity.length === 1 && integrity[0].integrity_check === "ok";
  if (fk.length > 0 || !integrityOk) {
    console.error(`[soak] DB HEALTH FAILURE at ${label}`);
    console.error("foreign_key_check:", fk);
    console.error("integrity_check:", integrity);
    process.exitCode = 1;
    return false;
  }
  return true;
}

async function main() {
  const database = await createMigratedDatabase(":memory:");
  const applicationD1 = compositeD1(d1Adapter(database), ALL_PERMISSIONS);
  const dataset = buildLargeDataset({ studentCount: 5, seed: 7 });
  await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: applicationD1 };
  const call = makeCallerAdapter(privateKey, environment);

  async function revisionOf(resource) {
    const row = database.prepare("SELECT revision FROM tuition360_resource_revisions WHERE resource_key = ?").get(`tuition360:${resource}`);
    return row?.revision ?? 0;
  }

  const seenIds = new Set();
  let duplicateIds = 0;
  const durations = [];
  const memSamples = [];

  checkHealth(database, "before soak");

  for (let i = 0; i < ITERATIONS; i += 1) {
    const start = performance.now();
    const result = await runGoldenJourney({ call, environment, options, revisionOf, label: `iter-${i}-${Date.now()}` });
    const duration = performance.now() - start;
    durations.push(duration);

    for (const id of Object.values(result)) {
      if (seenIds.has(id)) duplicateIds += 1;
      seenIds.add(id);
    }

    if (i % 10 === 0) {
      if (global.gc) global.gc();
      memSamples.push({ iteration: i, ...process.memoryUsage() });
      checkHealth(database, `iteration ${i}`);
    }
  }

  checkHealth(database, "after soak");

  const enrolmentCount = database.prepare("SELECT count(*) AS c FROM tuition360_enrolments").get().c;
  const studentCount = database.prepare("SELECT count(*) AS c FROM tuition360_students").get().c;
  const reviewCount = database.prepare("SELECT count(*) AS c FROM tuition360_reviews").get().c;

  const sorted = [...durations].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const firstQuarter = durations.slice(0, Math.floor(durations.length / 4));
  const lastQuarter = durations.slice(-Math.floor(durations.length / 4));
  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

  console.log(JSON.stringify({
    iterations: ITERATIONS,
    duplicateIds,
    uniqueIdsCreated: seenIds.size,
    dbCounts: { studentCount, enrolmentCount, reviewCount },
    latencyMs: { p50, p95, min: sorted[0], max: sorted[sorted.length - 1] },
    latencyDrift: { firstQuarterAvg: avg(firstQuarter), lastQuarterAvg: avg(lastQuarter) },
    memSamples,
  }, null, 2));
}

function makeCallerAdapter(privateKey) {
  return async function call(method, path, body) {
    const token = await identityToken(privateKey);
    const headers = { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" };
    if (method !== "GET") headers.Origin = "https://tuition.example.invalid";
    return new Request(`https://tuition.example.invalid${path}`, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  };
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
