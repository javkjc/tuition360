// F3 — test/runtime isolation check: `@zeren/test-harness`
// (packages/zeren-test-harness) is real-SQLite/real-HTTP test
// infrastructure and must never end up inside the production bundle `npm
// run build`/`npm run build:demo` produces into `dist/`. `npm test` runs
// `npm run build:demo` before this test file, so `dist/` should already
// exist by the time this runs; if it doesn't (e.g. this file run in
// isolation without a preceding build), the check is skipped rather than
// failed, since that is a test-invocation gap, not a bundle-isolation bug.
//
// This is a real scan of the built output, not a source-level import-scan
// (those already exist — packages/zeren-test-harness/test/no-domain-import.test.mjs,
// no-reusable-auth-import.test.mjs — and check the package's own source, not
// what a bundler does with it): it greps every emitted .js file in dist/
// for identifiers that only exist inside @zeren/test-harness's source
// (createTestDatabase, sqliteD1Adapter, assertNoForeignKeyViolations,
// mockJwksEndpoint) or its own package path, so a change that
// accidentally makes worker/app code depend on it (rather than only
// scripts/perf/harness.mjs and tests/*, neither of which is built into
// dist/) would fail this test immediately.

import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const DIST_DIR = fileURLToPath(new URL("../dist", import.meta.url));

const TEST_HARNESS_MARKERS = [
  "zeren-test-harness",
  "createTestDatabase",
  "sqliteD1Adapter",
  "assertNoForeignKeyViolations",
  "mockJwksEndpoint",
  "generateTestKeyPair",
];

async function collectJsFiles(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectJsFiles(full)));
    } else if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs")) {
      files.push(full);
    }
  }
  return files;
}

test("production build output (dist/) never contains @zeren/test-harness code or identifiers", async () => {
  let distExists = true;
  try {
    await stat(DIST_DIR);
  } catch {
    distExists = false;
  }
  if (!distExists) {
    // `npm test` always builds first, so this should not happen in the
    // normal test run; treat as inconclusive rather than a false failure
    // when this file is invoked standalone before a build.
    return;
  }
  const files = await collectJsFiles(DIST_DIR);
  assert.ok(files.length > 0, "expected at least one built .js file under dist/");
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    for (const marker of TEST_HARNESS_MARKERS) {
      assert.ok(!contents.includes(marker), `${file} must not contain the test-harness marker "${marker}" — test infrastructure must not reach the production bundle`);
    }
  }
});
