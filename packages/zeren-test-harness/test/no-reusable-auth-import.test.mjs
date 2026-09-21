// Boundary test, explicitly re-confirmed per the Z5 brief's standing rule:
// @zeren/test-harness must never import from the vendored @zeren/reusable-auth
// package. It understands the generic concept of a signed test identity
// token verified against a JWKS endpoint (identity.mjs), not that package's
// internals — Tuition360 supplies its own adapter in scripts/perf/harness.mjs.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

const IMPORT_SPECIFIER_PATTERN = /(?:from\s+["']([^"']+)["'])|(?:\bimport\(\s*["']([^"']+)["']\s*\))|(?:\brequire\(\s*["']([^"']+)["']\s*\))/g;

async function listSourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listSourceFiles(fullPath)));
    } else if (entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

test("packages/zeren-test-harness/src never imports @zeren/reusable-auth or its worker/integration source paths", async () => {
  const files = await listSourceFiles(SRC_DIR);
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    for (const match of contents.matchAll(IMPORT_SPECIFIER_PATTERN)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      assert.ok(!specifier.includes("reusable-auth"), `${path.relative(SRC_DIR, file)} imports "${specifier}" — the generic test harness must never touch the vendored reusable-auth package`);
      assert.ok(!specifier.includes("access-control"), `${path.relative(SRC_DIR, file)} imports "${specifier}" — access-control wiring is Tuition360-specific`);
    }
  }
});
