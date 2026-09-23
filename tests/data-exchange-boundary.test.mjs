// Z4/Z7 boundary test — mirrors packages/zeren-pagination/test/no-domain-import.test.mjs:
// the generic data-exchange core now lives entirely in
// packages/zeren-data-exchange/src (core.ts, formats.ts, csv.ts, xlsx.ts,
// json-format.ts) and must never import a Tuition360 entity-specific module
// (Student, Guardian, Curriculum, Lesson, Enrolment, Review, Report) or
// contain a literal Tuition360 dataset identifier. Dataset adapters for
// those entities (app/lib/domain/student-import.ts,
// app/lib/domain/curriculum-import.ts) import the app-level binding in
// app/lib/data-exchange/{core,formats,registry}.ts, never the other way
// round, and Tuition360's own dataset registry
// (app/lib/data-exchange/registry.ts) is the only place a Tuition360
// dataset id may appear.
//
// packages/zeren-data-exchange/test/no-domain-import.test.mjs runs the
// equivalent checks as part of the package's own test suite; this file
// re-runs them from Tuition360's main suite (so `npm test` alone catches a
// regression) and additionally checks the Tuition360-side binding files.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const PACKAGE_SRC_DIR = fileURLToPath(new URL("../packages/zeren-data-exchange/src", import.meta.url));
const APP_CORE_PATH = fileURLToPath(new URL("../app/lib/data-exchange/core.ts", import.meta.url));
const APP_FORMATS_PATH = fileURLToPath(new URL("../app/lib/data-exchange/formats.ts", import.meta.url));
const APP_REGISTRY_PATH = fileURLToPath(new URL("../app/lib/data-exchange/registry.ts", import.meta.url));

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

// Literal application dataset identities that must never appear anywhere in
// the generic package's source text — the direct enforcement of 7.4's hard
// rule ("no `if (dataset === "students")` or equivalent knowledge in
// generic code"), covering error messages, defaults and fallback branches,
// not merely import specifiers.
const TUITION360_DATASET_IDS = ["students", "curriculum", "curriculumContent", "enrolments", "lessons", "reviews", "reports"];

async function importSpecifiers(path_) {
  const contents = await readFile(path_, "utf8");
  return [...contents.matchAll(IMPORT_SPECIFIER_PATTERN)].map((match) => match[1] ?? match[2] ?? match[3]);
}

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

function assertNoDomainImport(label, specifiers) {
  for (const specifier of specifiers) {
    for (const marker of DOMAIN_PATH_MARKERS) {
      assert.ok(
        !specifier.toLowerCase().includes(marker),
        `${label} imports "${specifier}", which references "${marker}" — this generic data-exchange module must never import an entity-specific dataset adapter`,
      );
    }
  }
}

test("packages/zeren-data-exchange/src never imports a Tuition360 entity-specific module", async () => {
  const files = await listSourceFiles(PACKAGE_SRC_DIR);
  assert.ok(files.length > 0, "expected to find source files under packages/zeren-data-exchange/src");
  for (const file of files) {
    const specifiers = await importSpecifiers(file);
    assertNoDomainImport(path.relative(PACKAGE_SRC_DIR, file), specifiers);
  }
});

// Direct grep for a stray literal Tuition360 dataset id anywhere in the
// generic package's source text (not just in import specifiers) — checks
// error messages, default values and fallback branches specifically, since
// those are exactly where a stray reference tends to survive a refactor
// unnoticed.
test("packages/zeren-data-exchange/src contains no literal Tuition360 dataset identifier", async () => {
  const files = await listSourceFiles(PACKAGE_SRC_DIR);
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    for (const id of TUITION360_DATASET_IDS) {
      const quoted = new RegExp(`["'\`]${id}["'\`]`);
      assert.ok(
        !quoted.test(contents),
        `${path.relative(PACKAGE_SRC_DIR, file)} contains a literal reference to the Tuition360 dataset id "${id}" — the generic core must receive dataset identity only as an opaque, caller-supplied string`,
      );
    }
  }
});

// app/lib/data-exchange/core.ts is imported by client components (the
// import/export panels) for its format descriptors and capability
// resolution, so it must resolve the XLSX and JSON adapters through
// app/lib/data-exchange/formats.ts instead of importing them directly —
// otherwise the spreadsheet libraries would ship in the browser bundle. This
// is therefore a small, closed allowlist: only the generic package's core
// module and Tuition360's own dataset registry.
test("app/lib/data-exchange/core.ts only imports the generic package core and Tuition360's own registry", async () => {
  const specifiers = await importSpecifiers(APP_CORE_PATH);
  assert.ok(specifiers.length > 0, "expected core.ts to have at least one import");
  for (const specifier of specifiers) {
    assert.match(
      specifier,
      /zeren-data-exchange\/src\/core$|^\.\/registry$/,
      `unexpected import "${specifier}" in app/lib/data-exchange/core.ts`,
    );
  }
});

test("app/lib/data-exchange/formats.ts only imports the generic package formats/core and Tuition360's own registry", async () => {
  const specifiers = await importSpecifiers(APP_FORMATS_PATH);
  assert.ok(specifiers.length > 0, "expected formats.ts to have at least one import");
  for (const specifier of specifiers) {
    assert.match(
      specifier,
      /zeren-data-exchange\/src\/formats$|zeren-data-exchange\/src\/core$|^\.\/registry$/,
      `unexpected import "${specifier}" in app/lib/data-exchange/formats.ts`,
    );
  }
});

test("app/lib/data-exchange/registry.ts only imports the generic package's registry types", async () => {
  const specifiers = await importSpecifiers(APP_REGISTRY_PATH);
  assert.ok(specifiers.length > 0, "expected registry.ts to have at least one import");
  for (const specifier of specifiers) {
    assert.match(specifier, /zeren-data-exchange\/src\/core$/, `unexpected import "${specifier}" in app/lib/data-exchange/registry.ts`);
  }
});
