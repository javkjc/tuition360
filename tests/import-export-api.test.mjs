// N3 data import/export — real HTTP + real (test) JWT + real migrated
// SQLite coverage, reusing the shared scripts/perf harness (same pattern as
// tests/reviews-reports-lessons-pagination.test.mjs and
// tests/work-queue-api.test.mjs). This is the first file-upload/CSV-parsing
// surface in this codebase, so the import commit tests specifically prove
// every imported row goes through the exact same route handler
// (handleT1Request -> EduTrackService.createStudent/addGuardian) manual
// creation uses — never a parallel bulk-write path.

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import {
  BASE_ENVIRONMENT, ALL_PERMISSIONS,
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, makeCaller,
} from "../scripts/perf/harness.mjs";
import { handleStudentsImportPreview, handleStudentsImportCommit, handleStudentImportTemplate } from "../worker/import-export-api.ts";
import { handleT1Request } from "../worker/t1-api.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { buildXlsxTable, arrayBufferToBase64 } from "./xlsx-fixture.mjs";

const NO_MANAGE_PERMISSIONS = ALL_PERMISSIONS.filter((key) => key !== "students.manage");

async function buildEnvironment({ permissions = ALL_PERMISSIONS } = {}) {
  const dataset = buildSeedDatabase();
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, permissions) };
  return { dataset, applicationD1, privateKey, options, environment };
}

const HEADER = "student_name,student_date_of_birth,student_school_level,assigned_teacher_id,student_notes,guardian_name,guardian_relationship,guardian_email,guardian_phone";

async function readAllStudents(applicationD1) {
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  return (await repository.readResource("students")).payload;
}

// ---------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------

test("GET /api/import/students/template returns a downloadable CSV with the documented columns", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/import/students/template");
  const response = await handleStudentImportTemplate(request, environment, options);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/csv/);
  const text = await response.text();
  assert.match(text, /^student_name,student_date_of_birth,student_school_level,assigned_teacher_id/);
});

// ---------------------------------------------------------------------------
// Preview (dry-run, no writes)
// ---------------------------------------------------------------------------

test("preview: a valid CSV reports every row as valid with no writes performed", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\nNew Student One,2018-05-01,Primary 2,STF-tan,,Guardian One,Mother,guardian1@example.invalid,+65 9000 0001\n`;
  const { request } = await caller("POST", "/api/import/students/preview", { format: "csv", content: csv });
  const response = await handleStudentsImportPreview(request, environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 1, validRows: 1, invalidRows: 0, duplicateRows: 0 });
  assert.equal(body.rows[0].status, "valid");

  const before = await readAllStudents(applicationD1);
  assert.equal(before.students.some((student) => student.name === "New Student One"), false, "preview must not write anything");
});

test("preview: a required field missing is reported as an invalid row, not a whole-request failure", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\n,2018-05-01,Primary 2,STF-tan,,,,,\nValid Student,2018-06-01,Primary 2,STF-tan,,,,,\n`;
  const { request } = await caller("POST", "/api/import/students/preview", { format: "csv", content: csv });
  const response = await handleStudentsImportPreview(request, environment, options);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.summary, { totalRows: 2, validRows: 1, invalidRows: 1, duplicateRows: 0 });
  assert.equal(body.rows[0].status, "invalid");
  assert.match(body.rows[0].message, /student_name is required/);
  assert.equal(body.rows[1].status, "valid");
});

test("preview: a row matching an existing student's name+DOB is flagged as a duplicate, not silently accepted", async () => {
  const { dataset, privateKey, environment, options } = await buildEnvironment();
  const existing = dataset.students[0];
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\n${existing.name},${existing.dateOfBirth},Primary 2,STF-tan,,,,,\n`;
  const { request } = await caller("POST", "/api/import/students/preview", { format: "csv", content: csv });
  const response = await handleStudentsImportPreview(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows[0].status, "duplicate");
});

test("preview: malformed CSV is rejected with a clear error, not a 500 or a partial parse", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/import/students/preview", { format: "csv", content: 'student_name\n"unterminated\n' });
  const response = await handleStudentsImportPreview(request, environment, options);
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error, "invalid_import_file");
});

test("preview: oversized field is reported as an invalid row", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const oversizedName = "x".repeat(200);
  const csv = `${HEADER}\n${oversizedName},2018-05-01,Primary 2,STF-tan,,,,,\n`;
  const { request } = await caller("POST", "/api/import/students/preview", { format: "csv", content: csv });
  const response = await handleStudentsImportPreview(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows[0].status, "invalid");
  assert.match(body.rows[0].message, /160 characters or fewer/);
});

test("preview: permission failure — a caller without students.manage is rejected", async () => {
  const { privateKey, environment, options } = await buildEnvironment({ permissions: NO_MANAGE_PERMISSIONS });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/import/students/preview", { format: "csv", content: `${HEADER}\nA,2018-05-01,P1,STF-tan,,,,,\n` });
  const response = await handleStudentsImportPreview(request, environment, options);
  assert.ok([401, 403].includes(response.status));
});

// ---------------------------------------------------------------------------
// Commit — real writes through the real route handler
// ---------------------------------------------------------------------------

test("commit: a valid row is created through the exact same route as manual creation, with a linked primary guardian", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\nImported Student,2018-05-01,Primary 2,STF-tan,Some notes here,Imported Guardian,Mother,guardian@example.invalid,+65 9000 0002\n`;
  const { request } = await caller("POST", "/api/import/students/commit", { format: "csv", content: csv });
  const response = await handleStudentsImportCommit(request, environment, options);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json().catch(() => null)));
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 1, created: 1, skipped: 0, errored: 0 });
  assert.equal(body.rows[0].status, "created");
  assert.ok(body.rows[0].studentId);

  // Verify the row went through the real domain path: fetch the student back
  // over the real HTTP route (not the import module's own bookkeeping) and
  // confirm it has every property createStudent() computes — initial,
  // status "active", createdAt/updatedAt — exactly as manual creation would.
  const readResponse = await handleT1Request((await caller("GET", `/api/students/${body.rows[0].studentId}`)).request, environment, options);
  assert.equal(readResponse.status, 200);
  const student = (await readResponse.json()).student;
  assert.equal(student.name, "Imported Student");
  assert.equal(student.initial, "I");
  assert.equal(student.status, "active");
  assert.equal(student.notes, "Some notes here");
  assert.ok(student.createdAt);
  assert.equal(student.assignedTeacherId, "STF-tan");

  const guardianReadResponse = await handleT1Request((await caller("GET", `/api/students/${body.rows[0].studentId}/guardians`)).request, environment, options);
  const guardians = (await guardianReadResponse.json()).guardians;
  assert.equal(guardians.length, 1);
  assert.equal(guardians[0].name, "Imported Guardian");
  assert.equal(guardians[0].email, "guardian@example.invalid");

  void applicationD1;
});

test("commit: mixed valid/invalid rows — valid rows commit, invalid rows are reported and never silently dropped", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\n`
    + "Good Student,2018-05-01,Primary 2,STF-tan,,,,,\n"
    + ",2018-05-01,Primary 2,STF-tan,,,,,\n" // missing name
    + "Another Good Student,2018-05-02,Primary 2,STF-tan,,,,,\n"
    + "Bad Date Student,not-a-date,Primary 2,STF-tan,,,,,\n";
  const { request } = await caller("POST", "/api/import/students/commit", { format: "csv", content: csv });
  const response = await handleStudentsImportCommit(request, environment, options);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.summary, { totalRows: 4, created: 2, skipped: 0, errored: 2 });
  assert.equal(body.rows.length, 4, "every row must appear in the result — none silently dropped");
  assert.equal(body.rows[0].status, "created");
  assert.equal(body.rows[1].status, "error");
  assert.equal(body.rows[2].status, "created");
  assert.equal(body.rows[3].status, "error");
});

test("commit: a duplicate row is skipped, not created, and reported as such", async () => {
  const { dataset, privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const existing = dataset.students[0];
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\n${existing.name},${existing.dateOfBirth},Primary 2,STF-tan,,,,,\n`;
  const { request } = await caller("POST", "/api/import/students/commit", { format: "csv", content: csv });
  const response = await handleStudentsImportCommit(request, environment, options);
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 1, created: 0, skipped: 1, errored: 0 });
  assert.equal(body.rows[0].status, "skipped");

  const after = await readAllStudents(applicationD1);
  assert.equal(after.students.filter((student) => student.name === existing.name).length, 1, "no duplicate row was created");
});

test("commit: a row referencing a nonexistent teacher surfaces the same domain error manual creation would raise", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\nGhost Teacher Student,2018-05-01,Primary 2,STF-does-not-exist,,,,,\n`;
  const { request } = await caller("POST", "/api/import/students/commit", { format: "csv", content: csv });
  const response = await handleStudentsImportCommit(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows[0].status, "error");
  assert.match(body.rows[0].message, /Assigned teacher not found/, "the exact domain-layer error from EduTrackService.createStudent must surface, proving no parallel validation path");
});

test("commit: Unicode student/guardian names import and round-trip correctly", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\n张三,2018-05-01,Primary 2,STF-tan,,李四,Mother,,\n`;
  const { request } = await caller("POST", "/api/import/students/commit", { format: "csv", content: csv });
  const response = await handleStudentsImportCommit(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows[0].status, "created");
  const readResponse = await handleT1Request((await caller("GET", `/api/students/${body.rows[0].studentId}`)).request, environment, options);
  assert.equal((await readResponse.json()).student.name, "张三");
});

test("commit: a spreadsheet-formula-like name imports as literal text (no formula is executed or specially interpreted on import)", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\n=HYPERLINK("http://evil.example"),2018-05-01,Primary 2,STF-tan,,,,,\n`;
  const { request } = await caller("POST", "/api/import/students/commit", { format: "csv", content: csv });
  const response = await handleStudentsImportCommit(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows[0].status, "created");
  const readResponse = await handleT1Request((await caller("GET", `/api/students/${body.rows[0].studentId}`)).request, environment, options);
  assert.equal((await readResponse.json()).student.name, '=HYPERLINK("http://evil.example")');
});

test("commit: permission failure — a caller without students.manage is rejected and nothing is written", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment({ permissions: NO_MANAGE_PERMISSIONS });
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\nUnauthorised Student,2018-05-01,Primary 2,STF-tan,,,,,\n`;
  const { request } = await caller("POST", "/api/import/students/commit", { format: "csv", content: csv });
  const response = await handleStudentsImportCommit(request, environment, options);
  assert.ok([401, 403].includes(response.status));

  const applicationRepository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const students = (await applicationRepository.readResource("students")).payload;
  assert.equal(students.students.some((student) => student.name === "Unauthorised Student"), false);
});

test("commit: retry behaviour — re-submitting the same file after a prior partial commit skips already-created rows and does not duplicate them", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\nRetry Student,2018-05-01,Primary 2,STF-tan,,,,,\n`;

  const first = await handleStudentsImportCommit((await caller("POST", "/api/import/students/commit", { format: "csv", content: csv })).request, environment, options);
  assert.deepEqual((await first.json()).summary, { totalRows: 1, created: 1, skipped: 0, errored: 0 });

  const second = await handleStudentsImportCommit((await caller("POST", "/api/import/students/commit", { format: "csv", content: csv })).request, environment, options);
  const secondBody = await second.json();
  assert.deepEqual(secondBody.summary, { totalRows: 1, created: 0, skipped: 1, errored: 0 });

  const students = (await readAllStudents(applicationD1)).students.filter((student) => student.name === "Retry Student");
  assert.equal(students.length, 1, "retrying the same import must not create a duplicate");
});

test("commit: malformed CSV is rejected before any write is attempted", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/import/students/commit", { format: "csv", content: 'student_name\n"unterminated\n' });
  const response = await handleStudentsImportCommit(request, environment, options);
  assert.equal(response.status, 400);
  const before = await readAllStudents(applicationD1);
  const seedCount = buildSeedDatabase().students.length;
  assert.equal(before.students.length, seedCount, "no row from a rejected file may be written");
});

// ---------------------------------------------------------------------------
// XLSX — same route, a binary format, base64-encoded upload envelope
// ---------------------------------------------------------------------------

const HEADER_COLUMNS = HEADER.split(",");

function studentXlsxUpload(rows) {
  const buffer = buildXlsxTable(HEADER_COLUMNS, rows);
  return { format: "xlsx", content: arrayBufferToBase64(buffer) };
}

test("preview: a valid XLSX workbook reports every row as valid through the real HTTP route, exactly like the equivalent CSV", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const upload = studentXlsxUpload([["XLSX Student One", "2018-05-01", "Primary 2", "STF-tan", "", "Guardian One", "Mother", "guardian1@example.invalid", "+65 9000 0001"]]);
  const { request } = await caller("POST", "/api/import/students/preview", upload);
  const response = await handleStudentsImportPreview(request, environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 1, validRows: 1, invalidRows: 0, duplicateRows: 0 });
  assert.equal(body.rows[0].status, "valid");

  const before = await readAllStudents(applicationD1);
  assert.equal(before.students.some((student) => student.name === "XLSX Student One"), false, "preview must not write anything");
});

test("commit: a valid XLSX workbook is created through the exact same route as CSV import, with a linked primary guardian", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const upload = studentXlsxUpload([["XLSX Imported Student", "2018-05-01", "Primary 2", "STF-tan", "Some notes", "XLSX Guardian", "Mother", "guardian@example.invalid", "+65 9000 0002"]]);
  const { request } = await caller("POST", "/api/import/students/commit", upload);
  const response = await handleStudentsImportCommit(request, environment, options);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json().catch(() => null)));
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 1, created: 1, skipped: 0, errored: 0 });
  assert.equal(body.rows[0].status, "created");
  assert.ok(body.rows[0].studentId);

  const readResponse = await handleT1Request((await caller("GET", `/api/students/${body.rows[0].studentId}`)).request, environment, options);
  assert.equal(readResponse.status, 200);
  const student = (await readResponse.json()).student;
  assert.equal(student.name, "XLSX Imported Student");
  assert.equal(student.notes, "Some notes");

  const guardianReadResponse = await handleT1Request((await caller("GET", `/api/students/${body.rows[0].studentId}/guardians`)).request, environment, options);
  const guardians = (await guardianReadResponse.json()).guardians;
  assert.equal(guardians.length, 1);
  assert.equal(guardians[0].name, "XLSX Guardian");
});

test("preview: a malformed (corrupt) .xlsx file is rejected with a clear 400, not a 500", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const corrupt = new Uint8Array(buildXlsxTable(HEADER_COLUMNS, [["A", "2018-05-01", "P1", "STF-tan", "", "", "", "", ""]]));
  corrupt.fill(0xff, corrupt.length - 120, corrupt.length); // shred the central directory
  const { request } = await caller("POST", "/api/import/students/preview", { format: "xlsx", content: arrayBufferToBase64(corrupt.buffer) });
  const response = await handleStudentsImportPreview(request, environment, options);
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error, "invalid_import_file");
  assert.match(body.message, /could not be read as an \.xlsx workbook/);
});

test("commit: a malformed (non-spreadsheet) .xlsx file is rejected before any write is attempted", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const notASpreadsheet = arrayBufferToBase64(new TextEncoder().encode("this is plain text, not a workbook").buffer);
  const { request } = await caller("POST", "/api/import/students/commit", { format: "xlsx", content: notASpreadsheet });
  const response = await handleStudentsImportCommit(request, environment, options);
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error, "invalid_import_file");
  const before = await readAllStudents(applicationD1);
  const seedCount = buildSeedDatabase().students.length;
  assert.equal(before.students.length, seedCount, "no row from a rejected file may be written");
});

test("preview: an XLSX upload sent with text content (not base64) is rejected as an invalid import request", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/import/students/preview", { format: "xlsx", content: "not base64 at all !!!" });
  const response = await handleStudentsImportPreview(request, environment, options);
  assert.equal(response.status, 400);
});
