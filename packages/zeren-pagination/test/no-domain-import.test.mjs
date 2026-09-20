// Boundary test: @zeren/pagination must never import Tuition360-specific
// domain code (students, guardians, curricula, enrolments, lessons,
// reviews, reports, or any other education-domain service). A Zeren module
// may be imported BY Tuition360; it must never import FROM it. This test
// reads the module's own source directly, rather than trusting a comment
// or a one-time grep, so a future edit that adds a domain import fails CI
// immediately instead of silently reintroducing a reverse dependency.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

const FORBIDDEN_IMPORT_PATTERN = /^\s*import[^;]*from\s+["'](.*)["']/gm;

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

test("packages/zeren-pagination/src has zero import statements at all", async () => {
  const files = await listSourceFiles(SRC_DIR);
  assert.ok(files.length > 0, "expected to find at least one source file under packages/zeren-pagination/src");
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    const matches = [...contents.matchAll(FORBIDDEN_IMPORT_PATTERN)];
    assert.equal(
      matches.length,
      0,
      `${path.relative(SRC_DIR, file)} must have zero import statements (found: ${matches.map((m) => m[1]).join(", ")}) — @zeren/pagination is a standalone, dependency-free module`,
    );
  }
});

const IMPORT_SPECIFIER_PATTERN = /(?:from\s+["']([^"']+)["'])|(?:\bimport\(\s*["']([^"']+)["']\s*\))|(?:\brequire\(\s*["']([^"']+)["']\s*\))/g;

// Deliberately scans only actual import/require specifiers, not full file
// text — a doc comment illustrating "sort keys are derived from free-text
// fields (student/guardian names, etc.)" is a legitimate example, not a
// reverse dependency, and must not fail this test.
test("packages/zeren-pagination/src never imports a Tuition360 domain path, even via a dynamic import or require", async () => {
  const files = await listSourceFiles(SRC_DIR);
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
