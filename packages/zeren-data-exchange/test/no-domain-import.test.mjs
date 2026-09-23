// Boundary test: @zeren/data-exchange must never import Tuition360-specific
// domain code (students, guardians, curricula, enrolments, lessons,
// reviews, reports, or any other education-domain service or route). A
// Zeren module may be imported BY Tuition360; it must never import FROM it.
// This test reads each module's own source directly, rather than trusting a
// comment or a one-time grep, so a future edit that adds a domain import or
// a hard-coded application dataset id fails CI immediately instead of
// silently reintroducing a reverse dependency.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

const IMPORT_SPECIFIER_PATTERN = /(?:from\s+["']([^"']+)["'])|(?:\bimport\(\s*["']([^"']+)["']\s*\))|(?:\brequire\(\s*["']([^"']+)["']\s*\))/g;

const DOMAIN_PATH_MARKERS = [
  "student",
  "guardian",
  "curriculum-import",
  "curriculum-validation",
  "curriculum-api",
  "edu-track-service",
  "enrolment",
  "lesson-template",
  "app/lib/domain",
  "app/services",
  "app/data",
  "app/components",
  "worker/repositories",
  "worker/curriculum",
  "worker/import-export-api",
  "worker/export-api",
];

/**
 * Literal application dataset identities that must never appear as a
 * quoted string anywhere in this package's source — not just outside an
 * import specifier. This is the direct check for 7.4's hard rule: no
 * `if (dataset === "students")` or equivalent knowledge of a Tuition360
 * dataset name, including in an error message, a default value, or a
 * fallback branch, which is exactly where a stray reference survives a
 * refactor unnoticed.
 */
const TUITION360_DATASET_IDS = ["students", "curriculum", "curriculumContent", "enrolments", "lessons", "reviews", "reports"];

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

test("packages/zeren-data-exchange/src never imports a Tuition360 domain path, even via a dynamic import or require", async () => {
  const files = await listSourceFiles(SRC_DIR);
  assert.ok(files.length > 0, "expected to find at least one source file under packages/zeren-data-exchange/src");
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    for (const match of contents.matchAll(IMPORT_SPECIFIER_PATTERN)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      for (const marker of DOMAIN_PATH_MARKERS) {
        assert.ok(
          !specifier.toLowerCase().includes(marker),
          `${path.relative(SRC_DIR, file)} imports "${specifier}", which references "${marker}" — a Zeren module must never import Tuition360-specific domain code`,
        );
      }
    }
  }
});

// Direct grep for a stray literal Tuition360 dataset id anywhere in the
// generic core's source text — including inside a string literal used as a
// comparison, a default, or an error message — not just in an import
// specifier. A quoted occurrence inside a doc-comment example (e.g.
// "for example, a dataset named students") would also fail this test on
// purpose: the generic core's source text should read as entity-neutral
// throughout, not merely have no active `dataset === "students"` branch.
test("packages/zeren-data-exchange/src contains no literal Tuition360 dataset identifier", async () => {
  const files = await listSourceFiles(SRC_DIR);
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    for (const id of TUITION360_DATASET_IDS) {
      const quoted = new RegExp(`["'\`]${id}["'\`]`);
      assert.ok(
        !quoted.test(contents),
        `${path.relative(SRC_DIR, file)} contains a literal reference to the Tuition360 dataset id "${id}" — the generic core must receive dataset identity only as an opaque, caller-supplied string, never as a hard-coded literal`,
      );
    }
  }
});
