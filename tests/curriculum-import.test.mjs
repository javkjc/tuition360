// Z4 — second data-exchange consumer real-path coverage (curriculum draft
// content). Same real HTTP + real (test) JWT + real migrated SQLite pattern
// as tests/import-export-api.test.mjs. These tests exist to prove the
// generic data-exchange core (app/lib/data-exchange/core.ts) is honestly
// reused by a materially different dataset — grouped rows, a domain command
// with a foreign-key dependency (relatedAssessmentDefinitionId), and
// create-new-draft-only semantics — not merely a second copy of the student
// import path with names swapped.

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { DEFINITION_IDS } from "../app/lib/domain/config.ts";
import {
  BASE_ENVIRONMENT, ALL_PERMISSIONS,
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, makeCaller,
} from "../scripts/perf/harness.mjs";
import { handleCurriculumImportPreview, handleCurriculumImportCommit, handleCurriculumImportTemplate } from "../worker/curriculum-import-api.ts";
import { handleExportRequest } from "../worker/export-api.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { buildXlsxTable, arrayBufferToBase64 } from "./xlsx-fixture.mjs";

const NO_MANAGE_PERMISSIONS = ALL_PERMISSIONS.filter((key) => key !== "curricula.manage");

async function buildEnvironment({ permissions = ALL_PERMISSIONS } = {}) {
  const dataset = buildSeedDatabase();
  const database = await createMigratedDatabase();
  const applicationD1 = await seedDatabase(database, dataset);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: compositeD1(applicationD1, permissions) };
  return { dataset, applicationD1, privateKey, options, environment };
}

const HEADER = "curriculum_code,curriculum_name,curriculum_description,curriculum_target_tier,curriculum_related_assessment_definition_id,curriculum_mid_review_lesson_number,curriculum_expected_duration_weeks,curriculum_final_review_requirements,lesson_title,lesson_overview,lesson_objectives,lesson_planned_activities";
const ASSESSMENT_ID = DEFINITION_IDS.assessmentCommunication;

function twoLessonCsv(code) {
  return `${HEADER}\n`
    + `${code},Imported Curriculum,A description,tier_b,${ASSESSMENT_ID},1,6,Complete the checklist,Lesson One,Overview one,Objective A;Objective B,Activity A;Activity B\n`
    + `${code},,,,,,,,Lesson Two,Overview two,Objective C,Activity C\n`;
}

async function readCurricula(applicationD1) {
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  return (await repository.readResource("curricula")).payload;
}

// ---------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------

test("GET /api/import/curriculum/template returns a downloadable CSV with the documented columns", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("GET", "/api/import/curriculum/template");
  const response = await handleCurriculumImportTemplate(request, environment, options);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/csv/);
  const text = await response.text();
  assert.match(text, /^curriculum_code,curriculum_name,curriculum_description/);
});

// ---------------------------------------------------------------------------
// Preview (dry-run, no writes)
// ---------------------------------------------------------------------------

test("preview: a valid grouped curriculum (one definition row + a continuation lesson row) reports both rows as valid, no writes", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = twoLessonCsv("IMP-001");
  const { request } = await caller("POST", "/api/import/curriculum/preview", { format: "csv", content: csv });
  const response = await handleCurriculumImportPreview(request, environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 2, valid: 2, invalid: 0, duplicate: 0 });
  assert.equal(body.rows[0].status, "valid");
  assert.equal(body.rows[1].status, "valid");
  assert.equal(body.rows[1].curriculumCode, "IMP-001");

  const before = await readCurricula(applicationD1);
  assert.equal(before.curriculumDefinitions.some((item) => item.code === "IMP-001"), false, "preview must not write anything");
});

test("preview: a curriculum_code matching an existing definition is flagged as a duplicate for every row in the group", async () => {
  const { dataset, privateKey, environment, options } = await buildEnvironment();
  const existingCode = dataset.curriculumDefinitions[0].code;
  const caller = makeCaller(privateKey, environment);
  const csv = twoLessonCsv(existingCode);
  const { request } = await caller("POST", "/api/import/curriculum/preview", { format: "csv", content: csv });
  const response = await handleCurriculumImportPreview(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows[0].status, "duplicate");
  assert.equal(body.rows[1].status, "duplicate");
});

test("preview: a continuation row for a curriculum_code with no introducing definition row is its own invalid row, not silently dropped or merged", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\nIMP-ORPHAN,,,,,,,,Orphan Lesson,Overview,Objective,Activity\n`;
  const { request } = await caller("POST", "/api/import/curriculum/preview", { format: "csv", content: csv });
  const response = await handleCurriculumImportPreview(request, environment, options);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.rows.length, 1, "the orphan row must still be reported");
  assert.equal(body.rows[0].status, "invalid");
  assert.match(body.rows[0].message, /required on the row that introduces curriculum_code/);
});

test("preview: an invalid lesson field is reported as an invalid row", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\nIMP-BADLESSON,Name,Desc,tier_b,${ASSESSMENT_ID},1,6,Reqs,,Overview,,\n`;
  const { request } = await caller("POST", "/api/import/curriculum/preview", { format: "csv", content: csv });
  const response = await handleCurriculumImportPreview(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows[0].status, "invalid");
  assert.match(body.rows[0].message, /Lesson title is required/);
});

test("preview: malformed CSV is rejected with a clear error, not a 500", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/import/curriculum/preview", { format: "csv", content: 'curriculum_code\n"unterminated\n' });
  const response = await handleCurriculumImportPreview(request, environment, options);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_import_file");
});

test("preview: permission failure — a caller without curricula.manage is rejected", async () => {
  const { privateKey, environment, options } = await buildEnvironment({ permissions: NO_MANAGE_PERMISSIONS });
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/import/curriculum/preview", { format: "csv", content: twoLessonCsv("IMP-002") });
  const response = await handleCurriculumImportPreview(request, environment, options);
  assert.ok([401, 403].includes(response.status));
});

// ---------------------------------------------------------------------------
// Commit — real writes through the real curriculum route handler
// ---------------------------------------------------------------------------

test("commit: a grouped curriculum is created through the exact same route as manual creation, as a brand-new v1 draft with its lessons in order", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = twoLessonCsv("IMP-010");
  const { request } = await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: csv });
  const response = await handleCurriculumImportCommit(request, environment, options);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json().catch(() => null)));
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 2, created: 2, skipped: 0, error: 0 });
  assert.equal(body.rows[0].status, "created");
  assert.equal(body.rows[1].status, "created");
  const curriculumId = body.rows[0].curriculumId;
  assert.ok(curriculumId);

  const repository = new D1EduTrackRepository(environment.DB, FULL_ACCESS_SCOPE);
  const database = await repository.load();
  const definition = database.curriculumDefinitions.find((item) => item.code === "IMP-010");
  assert.ok(definition, "the curriculum definition was actually persisted");
  assert.equal(definition.id, curriculumId);
  const version = database.curriculumVersions.find((item) => item.definitionId === definition.id);
  assert.equal(version.status, "draft");
  assert.equal(version.versionNumber, 1);
  const templates = database.lessonTemplates
    .filter((item) => item.curriculumVersionId === version.id)
    .sort((left, right) => left.order - right.order);
  assert.deepEqual(templates.map((item) => item.title), ["Lesson One", "Lesson Two"]);
  assert.deepEqual(templates.map((item) => item.order), [1, 2]);
  assert.deepEqual(templates[0].objectives, ["Objective A", "Objective B"]);
});

test("commit: a duplicate curriculum_code is skipped for every row in the group, not merged into the existing draft or published version", async () => {
  const { dataset, privateKey, environment, options } = await buildEnvironment();
  const existingCode = dataset.curriculumDefinitions[0].code;
  const existingDefinitionId = dataset.curriculumDefinitions[0].id;
  const caller = makeCaller(privateKey, environment);
  const csv = twoLessonCsv(existingCode);
  const { request } = await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: csv });
  const response = await handleCurriculumImportCommit(request, environment, options);
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 2, created: 0, skipped: 2, error: 0 });
  assert.equal(body.rows[0].status, "skipped");
  assert.match(body.rows[0].message, /already exists/);

  const repository = new D1EduTrackRepository(environment.DB, FULL_ACCESS_SCOPE);
  const database = await repository.load();
  const versionsForExisting = database.curriculumVersions.filter((item) => item.definitionId === existingDefinitionId);
  assert.equal(versionsForExisting.some((item) => item.status === "draft"), false, "no new draft was created for the existing curriculum — the import never merges into it");
});

test("commit: a row referencing an unknown assessment definition surfaces the same domain error manual creation would raise", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\nIMP-020,Name,Desc,tier_b,ASSESS-DOES-NOT-EXIST,1,6,Reqs,Lesson One,Overview,Objective,Activity\n`;
  const { request } = await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: csv });
  const response = await handleCurriculumImportCommit(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows[0].status, "error");
  assert.match(body.rows[0].message, /Selected assessment definition not found/, "the exact domain-layer error from EduTrackService.createCurriculum must surface, proving no parallel validation path");
});

test("commit: mixed rows — an invalid lesson row is reported as an error but does not block the other valid lesson rows in the same curriculum", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = `${HEADER}\n`
    + `IMP-030,Name,Desc,tier_b,${ASSESSMENT_ID},1,6,Reqs,Good Lesson,Overview,Objective,Activity\n`
    + `IMP-030,,,,,,,,,,,\n`; // second row: blank lesson title
  const { request } = await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: csv });
  const response = await handleCurriculumImportCommit(request, environment, options);
  const body = await response.json();
  assert.equal(body.rows.length, 2, "every row must appear in the result — none silently dropped");
  assert.equal(body.rows[0].status, "created");
  assert.equal(body.rows[1].status, "error");
  assert.match(body.rows[1].message, /Lesson title is required/);

  const repository = new D1EduTrackRepository(environment.DB, FULL_ACCESS_SCOPE);
  const database = await repository.load();
  const definition = database.curriculumDefinitions.find((item) => item.code === "IMP-030");
  assert.ok(definition, "the curriculum itself is still created even though one lesson row failed");
  const templates = database.lessonTemplates.filter((item) => item.curriculumVersionId === database.curriculumVersions.find((v) => v.definitionId === definition.id).id);
  assert.equal(templates.length, 1, "only the valid lesson was added");
});

test("commit: permission failure — a caller without curricula.manage is rejected and nothing is written", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment({ permissions: NO_MANAGE_PERMISSIONS });
  const caller = makeCaller(privateKey, environment);
  const csv = twoLessonCsv("IMP-040");
  const { request } = await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: csv });
  const response = await handleCurriculumImportCommit(request, environment, options);
  assert.ok([401, 403].includes(response.status));

  const applicationRepository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const curricula = (await applicationRepository.readResource("curricula")).payload;
  assert.equal(curricula.curriculumDefinitions.some((item) => item.code === "IMP-040"), false);
});

test("commit: retry behaviour — re-submitting the same file after a prior commit skips the now-existing curriculum and does not duplicate it", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const csv = twoLessonCsv("IMP-050");

  const first = await handleCurriculumImportCommit((await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: csv })).request, environment, options);
  assert.deepEqual((await first.json()).summary, { totalRows: 2, created: 2, skipped: 0, error: 0 });

  const second = await handleCurriculumImportCommit((await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: csv })).request, environment, options);
  assert.deepEqual((await second.json()).summary, { totalRows: 2, created: 0, skipped: 2, error: 0 });

  const repository = new D1EduTrackRepository(environment.DB, FULL_ACCESS_SCOPE);
  const database = await repository.load();
  assert.equal(database.curriculumDefinitions.filter((item) => item.code === "IMP-050").length, 1);
});

// ---------------------------------------------------------------------------
// Export round-trip — proves the same field shape both directions
// ---------------------------------------------------------------------------

test("export/curriculumContent + reimport round-trip: exporting an imported curriculum and reimporting it under a new code recreates the same lesson content", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const importCsv = twoLessonCsv("IMP-060");
  await handleCurriculumImportCommit((await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: importCsv })).request, environment, options);

  const exportResponse = await handleExportRequest((await caller("GET", "/api/export/curriculumContent")).request, environment, "curriculumContent", options);
  assert.equal(exportResponse.status, 200);
  const exportedCsv = await exportResponse.text();
  assert.match(exportedCsv, /IMP-060/);
  assert.match(exportedCsv, /Lesson One/);
  assert.match(exportedCsv, /Lesson Two/);

  // Re-import just the two rows for the curriculum just imported, under a new
  // code (the exported code itself is now a duplicate). The export lists
  // every curriculum in the centre, so pick out only the rows that mention
  // this one.
  const exportedLines = exportedCsv.split("\r\n").filter(Boolean);
  const header = exportedLines[0];
  const ownRows = exportedLines.slice(1).filter((line) => line.startsWith("IMP-060,"));
  assert.equal(ownRows.length, 2, "expected exactly the two lessons just imported");
  const reimportCsv = [header, ...ownRows.map((line) => line.replace("IMP-060", "IMP-060-COPY"))].join("\r\n") + "\r\n";
  const reimportResponse = await handleCurriculumImportCommit((await caller("POST", "/api/import/curriculum/commit", { format: "csv", content: reimportCsv })).request, environment, options);
  const reimportBody = await reimportResponse.json();
  assert.deepEqual(reimportBody.summary, { totalRows: 2, created: 2, skipped: 0, error: 0 });

  const repository = new D1EduTrackRepository(environment.DB, FULL_ACCESS_SCOPE);
  const database = await repository.load();
  const copy = database.curriculumDefinitions.find((item) => item.code === "IMP-060-COPY");
  assert.ok(copy);
  const copyTemplates = database.lessonTemplates.filter((item) => item.curriculumVersionId === database.curriculumVersions.find((v) => v.definitionId === copy.id).id);
  assert.deepEqual(copyTemplates.map((item) => item.title).sort(), ["Lesson One", "Lesson Two"]);
});

// ---------------------------------------------------------------------------
// XLSX — same grouped-rows route, a binary format
// ---------------------------------------------------------------------------

const HEADER_COLUMNS = HEADER.split(",");

function twoLessonXlsxUpload(code) {
  const rows = [
    [code, "Imported Curriculum", "A description", "tier_b", ASSESSMENT_ID, "1", "6", "Complete the checklist", "Lesson One", "Overview one", "Objective A;Objective B", "Activity A;Activity B"],
    [code, "", "", "", "", "", "", "", "Lesson Two", "Overview two", "Objective C", "Activity C"],
  ];
  const buffer = buildXlsxTable(HEADER_COLUMNS, rows);
  return { format: "xlsx", content: arrayBufferToBase64(buffer) };
}

test("preview: a valid grouped curriculum submitted as XLSX reports both rows as valid, exactly like the equivalent CSV, and performs no writes", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/import/curriculum/preview", twoLessonXlsxUpload("IMP-XLSX-001"));
  const response = await handleCurriculumImportPreview(request, environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 2, valid: 2, invalid: 0, duplicate: 0 });
  assert.equal(body.rows[0].status, "valid");
  assert.equal(body.rows[1].status, "valid");

  const before = await readCurricula(applicationD1);
  assert.equal(before.curriculumDefinitions.some((item) => item.code === "IMP-XLSX-001"), false, "preview must not write anything");
});

test("commit: a grouped curriculum submitted as XLSX is created through the exact same route as CSV import, as a brand-new v1 draft with its lessons in order", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const { request } = await caller("POST", "/api/import/curriculum/commit", twoLessonXlsxUpload("IMP-XLSX-010"));
  const response = await handleCurriculumImportCommit(request, environment, options);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json().catch(() => null)));
  const body = await response.json();
  assert.deepEqual(body.summary, { totalRows: 2, created: 2, skipped: 0, error: 0 });

  const repository = new D1EduTrackRepository(environment.DB, FULL_ACCESS_SCOPE);
  const database = await repository.load();
  const definition = database.curriculumDefinitions.find((item) => item.code === "IMP-XLSX-010");
  assert.ok(definition, "the curriculum definition was actually persisted");
  const version = database.curriculumVersions.find((item) => item.definitionId === definition.id);
  const templates = database.lessonTemplates
    .filter((item) => item.curriculumVersionId === version.id)
    .sort((left, right) => left.order - right.order);
  assert.deepEqual(templates.map((item) => item.title), ["Lesson One", "Lesson Two"]);
});

test("preview: a malformed (corrupt) .xlsx file is rejected with a clear 400, not a 500", async () => {
  const { privateKey, environment, options } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const corruptBuffer = buildXlsxTable(HEADER_COLUMNS, [["IMP-XLSX-BAD", "Name", "Desc", "tier_b", ASSESSMENT_ID, "1", "6", "Reqs", "Lesson", "Overview", "", ""]]);
  const corrupt = new Uint8Array(corruptBuffer);
  corrupt.fill(0xff, corrupt.length - 120, corrupt.length); // shred the central directory
  const { request } = await caller("POST", "/api/import/curriculum/preview", { format: "xlsx", content: arrayBufferToBase64(corrupt.buffer) });
  const response = await handleCurriculumImportPreview(request, environment, options);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_import_file");
});

test("commit: a malformed (non-spreadsheet) .xlsx file is rejected before any write is attempted", async () => {
  const { privateKey, environment, options, applicationD1 } = await buildEnvironment();
  const caller = makeCaller(privateKey, environment);
  const notASpreadsheet = arrayBufferToBase64(new TextEncoder().encode("this is plain text, not a workbook").buffer);
  const { request } = await caller("POST", "/api/import/curriculum/commit", { format: "xlsx", content: notASpreadsheet });
  const response = await handleCurriculumImportCommit(request, environment, options);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_import_file");

  const applicationRepository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const curricula = (await applicationRepository.readResource("curricula")).payload;
  const seedCodes = new Set(buildSeedDatabase().curriculumDefinitions.map((item) => item.code));
  assert.equal(curricula.curriculumDefinitions.filter((item) => !seedCodes.has(item.code)).length, 0, "no curriculum from a rejected file may be written");
});
