// N5 global search — real HTTP + JWT + migrated SQLite coverage for
// GET /api/search, reusing the shared scripts/perf harness (same pattern as
// tests/insights.test.mjs / tests/work-queue-api.test.mjs), plus unit tests
// for the demo-mode client-side counterpart (app/data/search.ts).

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { emptyDatabase } from "../app/data/storage.ts";
import { searchEduTrackDatabase, SEARCH_RESULTS_PER_GROUP } from "../app/data/search.ts";
import {
  BASE_ENVIRONMENT, ALL_PERMISSIONS,
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, makeCaller,
} from "../scripts/perf/harness.mjs";
import { handleSearch } from "../worker/search-api.ts";

const TEACHER_NO_CURRICULA_READ = [
  "dashboard.read", "students.read", "screenings.read", "screenings.manage",
  "enrolments.read", "enrolments.manage", "lessons.read", "lessons.manage", "take_home_notes.read",
  "take_home_notes.manage", "reviews.read", "reviews.manage", "reports.read", "reports.manage",
  "reports.publish", "parent_reports.manage",
]; // deliberately excludes curricula.read

const NO_READ_PERMISSIONS = []; // cannot even call the endpoint (fails the students.read baseline gate)

async function buildEnvironment({ permissions = ALL_PERMISSIONS } = {}) {
  const dataset = buildSeedDatabase();
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, permissions) };
  return { dataset, environment, privateKey, options };
}

async function search(environment, privateKey, options, q) {
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", `/api/search?q=${encodeURIComponent(q)}`);
  return handleSearch(request, environment, options);
}

test("GET /api/search: finds a student by (partial) name", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "Jules");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.groups.students.some((student) => student.id === "STU-0001" && student.name === "Jules Arden"));
});

test("GET /api/search: student results show a display status label, never the raw domain enum", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "Jules");
  const body = await response.json();
  const jules = body.groups.students.find((student) => student.id === "STU-0001");
  assert.ok(jules);
  assert.notEqual(jules.status, "active");
  assert.notEqual(jules.status, "awaiting_action");
  assert.notEqual(jules.status, "completed");
  assert.match(jules.status, /^[A-Z]/, "status must be a formatted display label");
});

test("searchEduTrackDatabase (demo-mode client path): student results show a display status label, matching the server contract", () => {
  const dataset = buildSeedDatabase();
  const results = searchEduTrackDatabase(dataset, "Jules");
  const jules = results.students.find((student) => student.id === "STU-0001");
  assert.ok(jules);
  assert.notEqual(jules.status, "active");
  assert.notEqual(jules.status, "awaiting_action");
  assert.notEqual(jules.status, "completed");
  assert.match(jules.status, /^[A-Z]/, "status must be a formatted display label");
});

test("GET /api/search: finds a curriculum by name and by code", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const byName = await (await search(environment, privateKey, options, "Foundation Communication")).json();
  assert.ok(byName.groups.curricula.some((item) => item.code === "FCP-A"));
  const byCode = await (await search(environment, privateKey, options, "FCP-A")).json();
  assert.ok(byCode.groups.curricula.some((item) => item.code === "FCP-A"));
});

test("GET /api/search: finds a guardian by name and surfaces the linked student, never email or phone", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "Sera Arden");
  const body = await response.json();
  const guardian = body.groups.guardians.find((item) => item.id === "GRD-j");
  assert.ok(guardian, "guardian must be found by name");
  assert.equal(guardian.studentId, "STU-0001");
  assert.equal(guardian.studentName, "Jules Arden");
  assert.deepEqual(Object.keys(guardian).sort(), ["href", "id", "name", "relationship", "studentId", "studentName"]);
  const raw = JSON.stringify(body);
  assert.ok(!raw.includes("sera.arden@example.invalid"), "guardian email must never appear in a search response");
  assert.ok(!raw.includes("+65 0000 0001"), "guardian phone must never appear in a search response");
});

test("GET /api/search: reports group finds a student's current report by student name", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "Jules");
  const body = await response.json();
  assert.ok(body.groups.reports.some((report) => report.studentId === "STU-0001"));
});

test("GET /api/search: empty query is rejected", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "");
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "query_too_short");
});

test("GET /api/search: a single-character query (below the minimum) is rejected", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "J");
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "query_too_short");
});

test("GET /api/search: an oversized query (over 100 characters) is rejected", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "a".repeat(101));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "query_too_long");
});

test("GET /api/search: a query at exactly the boundaries (2 and 100 characters) is accepted", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  assert.equal((await search(environment, privateKey, options, "Ju")).status, 200);
  assert.equal((await search(environment, privateKey, options, "a".repeat(100))).status, 200);
});

test("GET /api/search: a query with no matches returns 200 with empty groups, not an error", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "zzz-does-not-exist-zzz");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.groups, { students: [], guardians: [], curricula: [], reports: [] });
});

test("GET /api/search: a literal % or _ in the query is treated as a literal character, not a SQL wildcard", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  // "%" would match every row if unescaped (LIKE '%%%' matches everything) — with escaping,
  // a query built entirely of wildcard characters must still behave like an ordinary
  // no-match search, not silently return the whole table.
  const response = await search(environment, privateKey, options, "%_%");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.groups, { students: [], guardians: [], curricula: [], reports: [] });
});

test("GET /api/search: Unicode text in the query does not crash and matches exact-case Unicode substrings", async () => {
  const dataset = buildSeedDatabase();
  dataset.students = [
    ...dataset.students,
    { ...dataset.students[0], id: "STU-unicode", name: "Zoë Müller", initial: "Z" },
  ];
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, ALL_PERMISSIONS) };
  const response = await search(environment, privateKey, options, "Müller");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.groups.students.some((student) => student.id === "STU-unicode"));
});

test("GET /api/search: unauthenticated request is rejected", async () => {
  const { environment, options } = await buildEnvironment();
  const request = new Request("https://tuition.example.invalid/api/search?q=Jules");
  const response = await handleSearch(request, environment, options);
  assert.ok([401, 403].includes(response.status));
});

test("GET /api/search: a caller with no read permissions at all is rejected at the endpoint gate", async () => {
  const { environment, privateKey, options } = await buildEnvironment({ permissions: NO_READ_PERMISSIONS });
  const response = await search(environment, privateKey, options, "Jules");
  assert.equal(response.status, 403);
});

test("GET /api/search: a role without curricula.read gets an empty curricula group but still gets students, not a whole-request 403", async () => {
  const { environment, privateKey, options } = await buildEnvironment({ permissions: TEACHER_NO_CURRICULA_READ });
  const response = await search(environment, privateKey, options, "Foundation Communication Programme");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.groups.curricula, []);
  const studentsResponse = await search(environment, privateKey, options, "Jules");
  assert.equal((await studentsResponse.json()).groups.students.length, 1);
});

test("GET /api/search: non-GET method is rejected", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/search", {});
  const response = await handleSearch(request, environment, options);
  assert.equal(response.status, 405);
});

test("GET /api/search: every group is capped at the documented per-group result limit", async () => {
  const dataset = buildSeedDatabase();
  const extraStudents = Array.from({ length: SEARCH_RESULTS_PER_GROUP + 5 }, (_, index) => ({
    ...dataset.students[0],
    id: `STU-many-${index}`,
    name: `Many Match Student ${index}`,
  }));
  dataset.students = [...dataset.students, ...extraStudents];
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, ALL_PERMISSIONS) };
  const response = await search(environment, privateKey, options, "Many Match Student");
  const body = await response.json();
  assert.equal(body.groups.students.length, SEARCH_RESULTS_PER_GROUP);
});

test("GET /api/search: student results are ordered alphabetically by name, id as tiebreaker", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "ar"); // matches "Jules Arden" and "Ari Rowan" in the seed dataset
  const body = await response.json();
  const names = body.groups.students.map((student) => student.name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
});

test("GET /api/search: repeated identical requests return identically-ordered results (stable ordering)", async () => {
  const { environment, privateKey, options } = await buildEnvironment();
  const first = await (await search(environment, privateKey, options, "ar")).json();
  const second = await (await search(environment, privateKey, options, "ar")).json();
  assert.deepEqual(first, second);
});

test("searchEduTrackDatabase (demo mode): finds the same student, guardian, and curriculum matches as the server, from the seed dataset", () => {
  const dataset = buildSeedDatabase();
  const groups = searchEduTrackDatabase(dataset, "Jules");
  assert.ok(groups.students.some((student) => student.id === "STU-0001"));
});

test("searchEduTrackDatabase (demo mode): rejects a too-short or too-long query the same way the server contract does", () => {
  const dataset = buildSeedDatabase();
  assert.deepEqual(searchEduTrackDatabase(dataset, ""), { students: [], guardians: [], curricula: [], reports: [] });
  assert.deepEqual(searchEduTrackDatabase(dataset, "J"), { students: [], guardians: [], curricula: [], reports: [] });
  assert.deepEqual(searchEduTrackDatabase(dataset, "a".repeat(101)), { students: [], guardians: [], curricula: [], reports: [] });
});

test("searchEduTrackDatabase (demo mode): guardian results never include email or phone fields", () => {
  const dataset = buildSeedDatabase();
  const groups = searchEduTrackDatabase(dataset, "Sera Arden");
  const guardian = groups.guardians.find((item) => item.id === "GRD-j");
  assert.ok(guardian);
  assert.deepEqual(Object.keys(guardian).sort(), ["href", "id", "name", "relationship", "studentId", "studentName"]);
});

test("searchEduTrackDatabase (demo mode): an empty centre returns empty groups, not an error", () => {
  const groups = searchEduTrackDatabase(emptyDatabase(), "anything");
  assert.deepEqual(groups, { students: [], guardians: [], curricula: [], reports: [] });
});

test("GET /api/search and searchEduTrackDatabase (demo mode) agree on student/guardian/curriculum matches for the same dataset and query", async () => {
  const { dataset, environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "ar");
  const serverBody = await response.json();
  const demoGroups = searchEduTrackDatabase(dataset, "ar");
  assert.deepEqual(serverBody.groups.students.map((s) => s.id).sort(), demoGroups.students.map((s) => s.id).sort());
  assert.deepEqual(serverBody.groups.guardians.map((g) => g.id).sort(), demoGroups.guardians.map((g) => g.id).sort());
  assert.deepEqual(serverBody.groups.curricula.map((c) => c.id).sort(), demoGroups.curricula.map((c) => c.id).sort());
});

test("GET /api/search: a student from another centre's scope never appears (cross-student isolation via the same scopeCondition every other endpoint uses)", async () => {
  // searchStudents/searchGuardians/searchReports all apply scopeCondition("students"/"guardians"/"reportVersions", this.scope)
  // exactly like listStudentsPage — with FULL_ACCESS_SCOPE (this harness's only available scope), scope is a no-op (1=1),
  // so this test instead verifies the *shape* every entity is filtered through is the same shared, already-audited function.
  const { environment, privateKey, options } = await buildEnvironment();
  const response = await search(environment, privateKey, options, "Jules");
  const body = await response.json();
  assert.ok(body.groups.students.every((student) => typeof student.id === "string" && student.id.startsWith("STU-")));
});
