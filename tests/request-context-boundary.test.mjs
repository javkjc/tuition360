// Z9 boundary test — mirrors tests/data-exchange-boundary.test.mjs and
// packages/zeren-{pagination,test-harness}/test/no-domain-import.test.mjs:
// the generic request/audit-context module (worker/request-context.ts,
// worker/request-observability.ts) must never import a Tuition360
// entity-specific module (Student, Guardian, Curriculum, Enrolment, Lesson,
// Review, Report). Unlike the test harness, Request Context is NOT claimed
// to be independent of @zeren/reusable-auth — it legitimately reuses
// `createRequestId`/`createRuntimeLogger` from `@zeren/reusable-auth/logging`
// (see docs/implementation/REQUEST_CONTEXT.md) — so that import is expected
// and allowed here; this test enforces domain-entity isolation only, not
// auth-dependency isolation. Reads the modules' own source directly so a
// future edit that adds a domain import fails immediately rather than
// silently reintroducing a reverse dependency.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const REQUEST_CONTEXT_PATH = fileURLToPath(new URL("../worker/request-context.ts", import.meta.url));
const REQUEST_OBSERVABILITY_PATH = fileURLToPath(new URL("../worker/request-observability.ts", import.meta.url));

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
  "curriculum",
  "enrolment",
  "lesson",
  "review",
  "report",
  "app/lib/domain",
  "app/services",
  "app/data",
  "worker/repositories",
  "worker/domain-validation",
  "worker/t1-api",
  "worker/t2-api",
  "worker/lesson-api",
  "worker/review-api",
  "worker/take-home-note-api",
  "worker/next-curriculum-api",
  "worker/share-api",
  "worker/parent-report",
  "worker/curriculum",
];

function assertNoDomainImport(label, specifiers) {
  for (const specifier of specifiers) {
    for (const marker of DOMAIN_PATH_MARKERS) {
      assert.ok(
        !specifier.toLowerCase().includes(marker),
        `${label} imports "${specifier}", which references "${marker}" — this generic request-context module must never import a Tuition360 entity-specific module`,
      );
    }
  }
}

test("worker/request-context.ts never imports a Tuition360 entity-specific module", async () => {
  const specifiers = await importSpecifiers(REQUEST_CONTEXT_PATH);
  assert.ok(specifiers.length > 0, "expected request-context.ts to have at least one import (@zeren/reusable-auth/logging)");
  assertNoDomainImport("worker/request-context.ts", specifiers);
});

// request-context.ts legitimately depends on @zeren/reusable-auth for
// createRequestId (see docs/implementation/REQUEST_CONTEXT.md) — this is a
// small, closed allowlist of what it may import, not an open-ended one.
test("worker/request-context.ts only imports @zeren/reusable-auth", async () => {
  const specifiers = await importSpecifiers(REQUEST_CONTEXT_PATH);
  for (const specifier of specifiers) {
    assert.match(specifier, /^@zeren\/reusable-auth\//, `unexpected import "${specifier}" in worker/request-context.ts`);
  }
});

test("worker/request-observability.ts never imports a Tuition360 entity-specific module", async () => {
  const specifiers = await importSpecifiers(REQUEST_OBSERVABILITY_PATH);
  assert.ok(specifiers.length > 0, "expected request-observability.ts to have at least one import");
  assertNoDomainImport("worker/request-observability.ts", specifiers);
});

// request-observability.ts is allowed to import @zeren/reusable-auth (same
// reason as request-context.ts) and its sibling request-context.ts (for
// routeClassOf) — nothing else.
test("worker/request-observability.ts only imports @zeren/reusable-auth and ./request-context", async () => {
  const specifiers = await importSpecifiers(REQUEST_OBSERVABILITY_PATH);
  for (const specifier of specifiers) {
    assert.match(
      specifier,
      /^@zeren\/reusable-auth\/|^\.\/request-context$/,
      `unexpected import "${specifier}" in worker/request-observability.ts`,
    );
  }
});
