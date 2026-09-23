// Z9/F8 boundary test — mirrors tests/data-exchange-boundary.test.mjs and
// packages/zeren-{pagination,test-harness}/test/no-domain-import.test.mjs.
//
// F8 split the previous single `worker/request-context.ts` into a generic
// core (packages/zeren-request-context/src/index.ts, zero dependency on any
// authentication package — id minting is injected via `RequestIdFactory`)
// and a thin Tuition360 integration layer (worker/request-context.ts) that
// supplies `createRequestId` from `@zeren/reusable-auth/logging` as the
// concrete factory. worker/request-observability.ts remains an integration
// module: it legitimately depends on `@zeren/reusable-auth/logging`'s
// `createRuntimeLogger` for structured, redacted log emission — see
// docs/implementation/REQUEST_CONTEXT.md.
//
// This test enforces: (1) the generic core has zero import of any kind,
// (2) neither the generic core nor the integration layer imports a
// Tuition360 entity-specific module, (3) the integration layer's import
// list is a small, closed allowlist. It reads each module's own source
// directly so a future edit that adds a domain import — or re-inlines the
// auth dependency into the generic core — fails immediately.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const REQUEST_CONTEXT_PATH = fileURLToPath(new URL("../worker/request-context.ts", import.meta.url));
const REQUEST_OBSERVABILITY_PATH = fileURLToPath(new URL("../worker/request-observability.ts", import.meta.url));
const GENERIC_CORE_PATH = fileURLToPath(new URL("../packages/zeren-request-context/src/index.ts", import.meta.url));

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

test("packages/zeren-request-context/src/index.ts has zero import statements at all", async () => {
  const specifiers = await importSpecifiers(GENERIC_CORE_PATH);
  assert.equal(
    specifiers.length,
    0,
    `expected the generic request-context core to have zero imports (found: ${specifiers.join(", ")}) — id minting must be injected, never imported`,
  );
});

test("worker/request-context.ts never imports a Tuition360 entity-specific module", async () => {
  const specifiers = await importSpecifiers(REQUEST_CONTEXT_PATH);
  assert.ok(specifiers.length > 0, "expected request-context.ts to have at least one import (@zeren/reusable-auth/logging)");
  assertNoDomainImport("worker/request-context.ts", specifiers);
});

// request-context.ts legitimately depends on @zeren/reusable-auth for
// createRequestId (see docs/implementation/REQUEST_CONTEXT.md) and on the
// generic @zeren/request-context core it binds that factory into — this is
// a small, closed allowlist of what it may import, not an open-ended one.
test("worker/request-context.ts only imports @zeren/reusable-auth and the generic request-context core", async () => {
  const specifiers = await importSpecifiers(REQUEST_CONTEXT_PATH);
  for (const specifier of specifiers) {
    assert.match(
      specifier,
      /^@zeren\/reusable-auth\/|zeren-request-context\/src\/index$/,
      `unexpected import "${specifier}" in worker/request-context.ts`,
    );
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
