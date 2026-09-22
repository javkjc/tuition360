// Z4/Z7 boundary test — mirrors packages/zeren-pagination/test/no-domain-import.test.mjs:
// the generic data-exchange core (app/lib/data-exchange/core.ts) must never
// import a Tuition360 entity-specific module (Student, Guardian, Curriculum,
// Lesson, Enrolment, Review, Report). Dataset adapters for those entities
// (app/lib/domain/student-import.ts, app/lib/domain/curriculum-import.ts)
// import the core, never the other way round. Reads the module's own source
// directly so a future edit that adds a domain import fails immediately
// rather than silently reintroducing a reverse dependency.
//
// Z7 adds two more generic format modules (app/lib/domain/xlsx.ts,
// app/lib/domain/json-format.ts) resolved through
// app/lib/data-exchange/formats.ts. Those two are scanned the same way as
// core.ts below: they must also stay free of any Tuition360 entity import.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const CORE_PATH = fileURLToPath(new URL("../app/lib/data-exchange/core.ts", import.meta.url));
const FORMATS_PATH = fileURLToPath(new URL("../app/lib/data-exchange/formats.ts", import.meta.url));
const XLSX_PATH = fileURLToPath(new URL("../app/lib/domain/xlsx.ts", import.meta.url));
const JSON_FORMAT_PATH = fileURLToPath(new URL("../app/lib/domain/json-format.ts", import.meta.url));

const IMPORT_SPECIFIER_PATTERN = /(?:from\s+["']([^"']+)["'])|(?:\bimport\(\s*["']([^"']+)["']\s*\))|(?:\brequire\(\s*["']([^"']+)["']\s*\))/g;

async function importSpecifiers(path) {
  const contents = await readFile(path, "utf8");
  return [...contents.matchAll(IMPORT_SPECIFIER_PATTERN)].map((match) => match[1] ?? match[2] ?? match[3]);
}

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

test("app/lib/data-exchange/core.ts never imports a Tuition360 entity-specific module", async () => {
  const specifiers = await importSpecifiers(CORE_PATH);
  assert.ok(specifiers.length > 0, "expected the core module to have at least one import (the generic CSV format adapter)");
  assertNoDomainImport("app/lib/data-exchange/core.ts", specifiers);
});

// core.ts is imported by client components (the import/export panels) for its
// format descriptors and capability registry, so it must resolve the XLSX
// and JSON adapters through app/lib/data-exchange/formats.ts instead of
// importing them directly — otherwise the spreadsheet libraries would ship
// in the browser bundle (see the module doc comment in both files). This is
// therefore a small, CLOSED allowlist, not an open-ended one: exactly the
// generic CSV format module core.ts is allowed to import.
test("app/lib/data-exchange/core.ts only imports the generic CSV format module", async () => {
  const specifiers = await importSpecifiers(CORE_PATH);
  for (const specifier of specifiers) {
    assert.match(specifier, /\/domain\/csv$/, `unexpected import "${specifier}" in the generic data-exchange core`);
  }
});

test("app/lib/data-exchange/formats.ts never imports a Tuition360 entity-specific module", async () => {
  const specifiers = await importSpecifiers(FORMATS_PATH);
  assertNoDomainImport("app/lib/data-exchange/formats.ts", specifiers);
});

// formats.ts is the one place allowed to resolve the XLSX/JSON adapters
// (plus the core module they are all built on) — again a small closed
// allowlist, not an open-ended one.
test("app/lib/data-exchange/formats.ts only imports the generic core, XLSX and JSON format modules", async () => {
  const specifiers = await importSpecifiers(FORMATS_PATH);
  assert.ok(specifiers.length > 0, "expected formats.ts to resolve at least the XLSX and JSON adapters");
  for (const specifier of specifiers) {
    assert.match(
      specifier,
      /^\.\/core$|\/domain\/xlsx$|\/domain\/json-format$/,
      `unexpected import "${specifier}" in app/lib/data-exchange/formats.ts`,
    );
  }
});

test("app/lib/domain/xlsx.ts never imports a Tuition360 entity-specific module", async () => {
  const specifiers = await importSpecifiers(XLSX_PATH);
  assertNoDomainImport("app/lib/domain/xlsx.ts", specifiers);
});

// The XLSX adapter is generic like csv.ts: it may only import the two
// read/write spreadsheet libraries and the shared data-exchange core types —
// nothing dataset-specific.
test("app/lib/domain/xlsx.ts only imports the spreadsheet libraries and the generic data-exchange core", async () => {
  const specifiers = await importSpecifiers(XLSX_PATH);
  assert.ok(specifiers.length > 0, "expected the XLSX adapter to have at least one import");
  for (const specifier of specifiers) {
    assert.match(
      specifier,
      /^read-excel-file\/universal$|^write-excel-file\/universal$|\/data-exchange\/core$/,
      `unexpected import "${specifier}" in app/lib/domain/xlsx.ts`,
    );
  }
});

test("app/lib/domain/json-format.ts never imports a Tuition360 entity-specific module", async () => {
  const specifiers = await importSpecifiers(JSON_FORMAT_PATH);
  assertNoDomainImport("app/lib/domain/json-format.ts", specifiers);
});

// The JSON adapter is generic like csv.ts: it may only import the shared
// data-exchange core types — no third-party library, no dataset module.
test("app/lib/domain/json-format.ts only imports the generic data-exchange core", async () => {
  const specifiers = await importSpecifiers(JSON_FORMAT_PATH);
  assert.ok(specifiers.length > 0, "expected the JSON adapter to have at least one import");
  for (const specifier of specifiers) {
    assert.match(specifier, /\/data-exchange\/core$/, `unexpected import "${specifier}" in app/lib/domain/json-format.ts`);
  }
});
