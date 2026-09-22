// Boundary test: @zeren/test-harness must never import Tuition360-specific
// domain code (students, guardians, curricula, enrolments, lessons,
// reviews, reports, or any other education-domain service/repository).
// Mirrors packages/zeren-pagination/test/no-domain-import.test.mjs. Reads
// the module's own source directly so a future edit that adds a domain
// import fails immediately instead of silently reintroducing a reverse
// dependency.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

const DOMAIN_PATH_MARKERS = [
  "students",
  "guardians",
  "curricula",
  "curriculum",
  "enrolments",
  "lessons",
  "reviews",
  "reports",
  "app/lib/domain",
  "app/services",
  "app/data",
  "worker/repositories",
  "worker/domain-validation",
  // Application UI code (Z8, 8.9): a generic test-infrastructure module has
  // no business rendering — or even importing — application React
  // components, whatever directory they happen to live in.
  "app/components",
  ".tsx",
];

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

const IMPORT_SPECIFIER_PATTERN = /(?:from\s+["']([^"']+)["'])|(?:\bimport\(\s*["']([^"']+)["']\s*\))|(?:\brequire\(\s*["']([^"']+)["']\s*\))/g;

test("packages/zeren-test-harness/src never imports a Tuition360 domain path, even via a dynamic import or require", async () => {
  const files = await listSourceFiles(SRC_DIR);
  assert.ok(files.length > 0, "expected to find at least one source file under packages/zeren-test-harness/src");
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    for (const match of contents.matchAll(IMPORT_SPECIFIER_PATTERN)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      for (const marker of DOMAIN_PATH_MARKERS) {
        assert.ok(
          !specifier.includes(marker),
          `${path.relative(SRC_DIR, file)} imports "${specifier}", which references "${marker}" — a Zeren module must never import Tuition360-specific domain code`,
        );
      }
    }
  }
});

test("packages/zeren-test-harness/src only imports node built-ins and the jose package", async () => {
  const files = await listSourceFiles(SRC_DIR);
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    for (const match of contents.matchAll(IMPORT_SPECIFIER_PATTERN)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      const isLocal = specifier.startsWith(".");
      const isNodeBuiltin = specifier.startsWith("node:");
      const isJose = specifier === "jose";
      assert.ok(
        isLocal || isNodeBuiltin || isJose,
        `${path.relative(SRC_DIR, file)} imports "${specifier}" — the generic test harness should only depend on node built-ins, jose, and its own modules`,
      );
    }
  }
});
