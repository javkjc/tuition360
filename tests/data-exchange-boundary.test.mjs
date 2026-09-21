// Z4 boundary test — mirrors packages/zeren-pagination/test/no-domain-import.test.mjs:
// the generic data-exchange core (app/lib/data-exchange/core.ts) must never
// import a Tuition360 entity-specific module (Student, Guardian, Curriculum,
// Lesson, Enrolment, Review, Report). Dataset adapters for those entities
// (app/lib/domain/student-import.ts, app/lib/domain/curriculum-import.ts)
// import the core, never the other way round. Reads the module's own source
// directly so a future edit that adds a domain import fails immediately
// rather than silently reintroducing a reverse dependency.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const CORE_PATH = fileURLToPath(new URL("../app/lib/data-exchange/core.ts", import.meta.url));

const IMPORT_SPECIFIER_PATTERN = /(?:from\s+["']([^"']+)["'])|(?:\bimport\(\s*["']([^"']+)["']\s*\))|(?:\brequire\(\s*["']([^"']+)["']\s*\))/g;

// Path-shaped markers only (never bare words like "review" or "report",
// which also appear in ordinary English prose inside comments/docstrings)
// so this test scans real import specifiers, not documentation text.
const DOMAIN_PATH_MARKERS = [
  "student",
  "guardian",
  "curriculum-import",
  "curriculum-validation",
  "curriculum-api",
  "edu-track-service",
  "enrolment",
  "lesson-template",
  "worker/repositories",
  "worker/curriculum",
  "worker/import-export-api",
  "worker/export-api",
];

test("app/lib/data-exchange/core.ts never imports a Tuition360 entity-specific module", async () => {
  const contents = await readFile(CORE_PATH, "utf8");
  const specifiers = [...contents.matchAll(IMPORT_SPECIFIER_PATTERN)].map((match) => match[1] ?? match[2] ?? match[3]);
  assert.ok(specifiers.length > 0, "expected the core module to have at least one import (the generic CSV format adapter)");
  for (const specifier of specifiers) {
    for (const marker of DOMAIN_PATH_MARKERS) {
      assert.ok(
        !specifier.toLowerCase().includes(marker),
        `app/lib/data-exchange/core.ts imports "${specifier}", which references "${marker}" — the generic data-exchange core must never import an entity-specific dataset adapter`,
      );
    }
  }
});

test("app/lib/data-exchange/core.ts only imports the generic CSV format module", async () => {
  const contents = await readFile(CORE_PATH, "utf8");
  const specifiers = [...contents.matchAll(IMPORT_SPECIFIER_PATTERN)].map((match) => match[1] ?? match[2] ?? match[3]);
  for (const specifier of specifiers) {
    assert.match(specifier, /\/domain\/csv$/, `unexpected import "${specifier}" in the generic data-exchange core`);
  }
});
