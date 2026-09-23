// N3 data export — real HTTP + JWT + migrated SQLite coverage for
// GET /api/export/:resource.

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { buildLargeDataset } from "../scripts/perf/dataset.mjs";
import {
  BASE_ENVIRONMENT, ALL_PERMISSIONS,
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, makeCaller,
} from "../scripts/perf/harness.mjs";
import { handleExportRequest, isExportResource } from "../worker/export-api.ts";
import { parseCsv } from "../packages/zeren-data-exchange/src/csv.ts";
import { EXPORT_RESOURCE_METADATA, exportResourcesForPanel } from "../app/lib/domain/export-registry.ts";

async function buildEnvironment({ dataset = buildSeedDatabase(), permissions = ALL_PERMISSIONS } = {}) {
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, permissions) };
  return { dataset, applicationD1, privateKey, options, environment };
}

const RESOURCE_PERMISSIONS = {
  students: "students.read",
  curriculum: "curricula.read",
  enrolments: "enrolments.read",
  lessons: "lessons.read",
  reviews: "reviews.read",
  reports: "reports.read",
};

test("isExportResource recognises exactly the six supported export resources", () => {
  for (const resource of Object.keys(RESOURCE_PERMISSIONS)) assert.equal(isExportResource(resource), true);
  assert.equal(isExportResource("audit"), false);
  assert.equal(isExportResource("share-tokens"), false);
});

for (const [resource, permission] of Object.entries(RESOURCE_PERMISSIONS)) {
  test(`GET /api/export/${resource}: permission enforcement — rejected without ${permission}`, async () => {
    const { privateKey, environment, options } = await buildEnvironment({ permissions: ALL_PERMISSIONS.filter((key) => key !== permission) });
    const caller = makeCaller(privateKey, environment);
    const { request } = await caller("GET", `/api/export/${resource}`);
    const response = await handleExportRequest(request, environment, resource, options);
    assert.ok([401, 403].includes(response.status), `expected auth failure for ${resource}, got ${response.status}`);
  });

  test(`GET /api/export/${resource}: succeeds with the right permission and returns well-formed CSV`, async () => {
    const { privateKey, environment, options } = await buildEnvironment();
    const caller = makeCaller(privateKey, environment);
    const { request } = await caller("GET", `/api/export/${resource}`);
    const response = await handleExportRequest(request, environment, resource, options);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(response.headers.get("content-disposition") ?? "", /attachment/);
    const text = await response.text();
    const parsed = parseCsv(text);
    assert.ok(parsed.headers.length > 0);
  });
}

test("GET /api/export/students: deterministic header order matches the documented shape", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/export/students");
  const response = await handleExportRequest(request, environment, "students", options);
  const parsed = parseCsv(await response.text());
  assert.deepEqual(parsed.headers, [
    "id", "name", "date_of_birth", "school_level", "assigned_teacher_id", "status", "notes",
    "primary_guardian_name", "primary_guardian_relationship", "primary_guardian_email", "primary_guardian_phone",
  ]);
});

test("GET /api/export/students: row count matches the seeded student count, one row per student", async () => {
  const { dataset, privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/export/students");
  const response = await handleExportRequest(request, environment, "students", options);
  const parsed = parseCsv(await response.text());
  assert.equal(parsed.rows.length, dataset.students.length);
});

test("GET /api/export/students: correct escaping of a name containing a comma, quote, and newline", async () => {
  const dataset = buildSeedDatabase();
  dataset.students = [...dataset.students, {
    id: "STU-export-test", schoolId: dataset.schools[0].id, initial: "E", name: 'Doe, "Jane"\nExtra',
    dateOfBirth: "2019-01-01", schoolLevel: "Primary 1", assignedTeacherId: dataset.staffUsers[0].id,
    status: "active", notes: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  }];
  const { privateKey, environment, options } = await buildEnvironment({ dataset });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/export/students");
  const response = await handleExportRequest(request, environment, "students", options);
  const text = await response.text();
  const parsed = parseCsv(text);
  const row = parsed.rows.find((item) => item.id === "STU-export-test");
  assert.equal(row.name, 'Doe, "Jane"\nExtra');
});

test("GET /api/export/students: a name beginning with a formula-injection character is neutralised in the exported CSV", async () => {
  const dataset = buildSeedDatabase();
  dataset.students = [...dataset.students, {
    id: "STU-formula-test", schoolId: dataset.schools[0].id, initial: "E", name: "=cmd|'/c calc'!A1",
    dateOfBirth: "2019-01-01", schoolLevel: "Primary 1", assignedTeacherId: dataset.staffUsers[0].id,
    status: "active", notes: "@SUM(1+1)", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  }];
  const { privateKey, environment, options } = await buildEnvironment({ dataset });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/export/students");
  const response = await handleExportRequest(request, environment, "students", options);
  const parsed = parseCsv(await response.text());
  const row = parsed.rows.find((item) => item.id === "STU-formula-test");
  assert.equal(row.name, "'=cmd|'/c calc'!A1");
  assert.equal(row.notes, "'@SUM(1+1)");
});

test("GET /api/export/reports: never includes a share token or any report-share field", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/export/reports");
  const response = await handleExportRequest(request, environment, "reports", options);
  const text = await response.text();
  const parsed = parseCsv(text);
  assert.equal(parsed.headers.includes("token"), false);
  assert.equal(parsed.headers.some((header) => header.includes("share")), false);
  assert.doesNotMatch(text, /share-token-/, "no seeded report-share token string may leak into the export");
});

test("GET /api/export/students: never includes a raw assessment/report score column", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/export/students");
  const response = await handleExportRequest(request, environment, "students", options);
  const parsed = parseCsv(await response.text());
  assert.equal(parsed.headers.some((header) => /score/i.test(header)), false);
});

test("GET /api/export/students: remains bounded and practical against a larger (200-student) dataset", async () => {
  const dataset = buildLargeDataset({ studentCount: 200 });
  const { privateKey, environment, options } = await buildEnvironment({ dataset });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/export/students");
  const started = Date.now();
  const response = await handleExportRequest(request, environment, "students", options);
  const elapsedMs = Date.now() - started;
  assert.equal(response.status, 200);
  const parsed = parseCsv(await response.text());
  assert.equal(parsed.rows.length, dataset.students.length);
  assert.ok(elapsedMs < 10000, `export of 200 students took ${elapsedMs}ms — expected a bounded, practical response time`);
});

test("GET /api/export/:resource: non-GET method is rejected", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/export/students", {});
  const response = await handleExportRequest(request, environment, "students", options);
  assert.equal(response.status, 405);
});

test("ExportDataPanel error messages use the display label, never the raw internal resource id", async () => {
  // downloadExport's onError calls used `resource` (e.g. "curriculumContent")
  // directly in the message shown to the user; a failed export read as
  // "Could not export curriculumContent..." instead of the display label.
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../app/components/ExportDataPanel.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /onError\(`Could not export \$\{resource\}/);
  assert.match(source, /onError\(`Could not export \$\{label\}/);
});

test("curriculumContent (full lesson-level export) is discoverable in the in-app Export panel, not just reachable by hand-constructing its URL", () => {
  // Previously showInPanel: false — a centre had no way to export full
  // lesson content (only the version/lesson-count summary "Curriculum
  // catalogue" gives) without already knowing the exact endpoint path.
  const panelResources = exportResourcesForPanel().map((item) => item.resource);
  assert.ok(panelResources.includes("curriculumContent"));
  assert.equal(EXPORT_RESOURCE_METADATA.curriculumContent.showInPanel, true);
  // Still distinguishable from the summary export by label.
  assert.notEqual(EXPORT_RESOURCE_METADATA.curriculumContent.label, EXPORT_RESOURCE_METADATA.curriculum.label);
});
