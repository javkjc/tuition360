// Z7 — XLSX format adapter unit tests.
//
// This is the first BINARY untrusted-input parser in this codebase, so the
// bulk of this file is malicious/pathological workbooks rather than happy
// paths: formula cells, hidden and extra worksheets, blank first sheets,
// oversized and over-long content, duplicate headers, corrupt archives and
// files that are simply not spreadsheets at all. Every one must fail as a
// structured `DataExchangeParseError`, never as an unhandled exception and
// never as a partial import.

import assert from "node:assert/strict";
import test from "node:test";

import { DataExchangeParseError, parseImportFile } from "../app/lib/data-exchange/core.ts";
import { XLSX_FORMAT_ADAPTER, XLSX_IMPORT_LIMITS, normalizeXlsxCell, parseXlsx, sanitizeWorksheetName, serializeXlsx } from "../packages/zeren-data-exchange/src/xlsx.ts";
import { buildXlsxFixture, buildXlsxTable } from "./xlsx-fixture.mjs";

async function rejects(buffer, pattern) {
  await assert.rejects(() => parseXlsx(buffer), (error) => {
    assert.ok(error instanceof DataExchangeParseError, `expected DataExchangeParseError, got ${error?.name}: ${error?.message}`);
    assert.match(error.message, pattern);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Happy path and canonical cell normalisation
// ---------------------------------------------------------------------------

test("parses the header row and data rows of the first worksheet into canonical string rows", async () => {
  const workbook = buildXlsxTable(["name", "level"], [["Ada", "Primary 1"], ["Grace", "Primary 2"]]);
  const parsed = await parseXlsx(workbook);
  assert.deepEqual(parsed.headers, ["name", "level"]);
  assert.deepEqual(parsed.rows, [{ name: "Ada", level: "Primary 1" }, { name: "Grace", level: "Primary 2" }]);
});

test("numbers, booleans and blanks are normalised to canonical strings — every cell is a string whatever its workbook type", async () => {
  const workbook = buildXlsxTable(["a", "b", "c", "d"], [["text", 42, true, null]]);
  const parsed = await parseXlsx(workbook);
  assert.deepEqual(parsed.rows, [{ a: "text", b: "42", c: "TRUE", d: "" }]);
  for (const value of Object.values(parsed.rows[0])) assert.equal(typeof value, "string");
});

test("normalizeXlsxCell renders numbers without scientific notation and dates as ISO 8601", () => {
  assert.equal(normalizeXlsxCell(1234567), "1234567");
  assert.equal(normalizeXlsxCell(0.0000001), "0.0000001");
  assert.equal(normalizeXlsxCell(1.5), "1.5");
  assert.equal(normalizeXlsxCell(new Date(Date.UTC(2019, 2, 1))), "2019-03-01");
  assert.equal(normalizeXlsxCell(new Date(Date.UTC(2019, 2, 1, 9, 30))), "2019-03-01T09:30:00.000Z");
  assert.equal(normalizeXlsxCell(false), "FALSE");
  assert.equal(normalizeXlsxCell(null), "");
});

test("normalizeXlsxCell rejects a value it cannot classify rather than coercing it to [object Object]", () => {
  assert.throws(() => normalizeXlsxCell({ nested: true }), DataExchangeParseError);
});

test("sanitizeWorksheetName strips the characters Excel forbids and bounds the length", () => {
  assert.equal(sanitizeWorksheetName("students"), "students");
  assert.equal(sanitizeWorksheetName("a/b:c*d?e[f]g"), "a b c d e f g");
  assert.equal(sanitizeWorksheetName("/////"), "Data");
  assert.ok(sanitizeWorksheetName("x".repeat(80)).length <= 31);
});

// ---------------------------------------------------------------------------
// Formula cells — never evaluated, never re-exported as live formulas
// ---------------------------------------------------------------------------

test("a formula cell imports as its last-computed cached value, never as the formula source text", async () => {
  const workbook = buildXlsxTable(["label", "total"], [["row", { formula: "1+1", cached: "2" }]]);
  const parsed = await parseXlsx(workbook);
  assert.equal(parsed.rows[0].total, "2");
  assert.notEqual(parsed.rows[0].total, "=1+1");
  assert.equal(parsed.rows[0].total.startsWith("="), false, "a formula must never arrive as text a downstream tool could re-evaluate");
});

test("a formula cell with no cached value imports as blank rather than executing anything", async () => {
  const workbook = buildXlsxTable(["label", "total"], [["row", { formula: "RAND()" }]]);
  const parsed = await parseXlsx(workbook);
  assert.equal(parsed.rows[0].total, "");
});

test("export writes a value beginning with = as a literal string cell, never as a live formula", async () => {
  const buffer = await serializeXlsx(["name"], [{ name: "=cmd|'/c calc'!A1" }], "students");
  const xml = new TextDecoder().decode(new Uint8Array(buffer));
  // The workbook is a zip; the sheet part is compressed, so assert on the
  // round trip instead: re-reading must yield the literal text back.
  assert.ok(xml.startsWith("PK"), "an .xlsx file is a zip archive");
  const parsed = await parseXlsx(buffer);
  assert.equal(parsed.rows[0].name, "=cmd|'/c calc'!A1");
  assert.equal(parsed.rows.length, 1);
});

// ---------------------------------------------------------------------------
// Worksheet selection
// ---------------------------------------------------------------------------

test("only the first worksheet is read — hidden and extra sheets are ignored, never merged, even when sheet 1 is not named Sheet1", async () => {
  const workbook = buildXlsxFixture([
    { name: "Roster", rows: [["name"], ["from sheet one"]] },
    { name: "Secret", hidden: true, rows: [["name"], ["from hidden sheet"]] },
    { name: "Extra", rows: [["name"], ["from sheet three"]] },
  ]);
  const parsed = await parseXlsx(workbook);
  assert.deepEqual(parsed.rows, [{ name: "from sheet one" }]);
});

test("a blank first worksheet is rejected even when a later worksheet has data", async () => {
  const workbook = buildXlsxFixture([
    { name: "Empty", rows: [] },
    { name: "Real", rows: [["name"], ["value"]] },
  ]);
  await rejects(workbook, /no header row/i);
});

// ---------------------------------------------------------------------------
// Blank rows and row accounting — no silent row loss
// ---------------------------------------------------------------------------

test("fully-blank rows are skipped, but a row with any content at all is kept and reported", async () => {
  const workbook = buildXlsxTable(["a", "b"], [["1", "2"], [null, null], ["3", ""], ["", ""], ["", "4"]]);
  const parsed = await parseXlsx(workbook);
  assert.deepEqual(parsed.rows, [{ a: "1", b: "2" }, { a: "3", b: "" }, { a: "", b: "4" }]);
});

test("row accounting: every non-blank data row appears exactly once in the parsed output", async () => {
  const dataRows = Array.from({ length: 25 }, (_, index) => [`name-${index}`, String(index)]);
  const withBlanks = dataRows.flatMap((row, index) => (index % 5 === 0 ? [row, [null, null]] : [row]));
  const parsed = await parseXlsx(buildXlsxTable(["name", "index"], withBlanks));
  assert.equal(parsed.rows.length, dataRows.length, "no row may be silently dropped or duplicated");
  assert.deepEqual(parsed.rows.map((row) => row.name), dataRows.map((row) => row[0]));
});

// ---------------------------------------------------------------------------
// Malformed / pathological workbooks
// ---------------------------------------------------------------------------

test("duplicate column headers are rejected, matching the CSV adapter", async () => {
  await rejects(buildXlsxTable(["name", "name"], [["a", "b"]]), /Duplicate column header/);
});

test("a blank column header is rejected", async () => {
  await rejects(buildXlsxTable(["name", ""], [["a", "b"]]), /Every column must have a header name/);
});

test("a data row with more columns than the header row is rejected rather than truncated", async () => {
  // The reader squares the sheet off at its widest row, so the third column
  // surfaces as a header with no name — either way it is a rejection, and the
  // extra cell is never silently dropped.
  const workbook = buildXlsxFixture([{ name: "Sheet1", rows: [["a", "b"], ["1", "2", "3"]] }]);
  await rejects(workbook, /Every column must have a header name|more columns than the header row/);
});

test("too many columns is rejected", async () => {
  const headers = Array.from({ length: XLSX_IMPORT_LIMITS.maxColumns + 1 }, (_, index) => `column_${index}`);
  await rejects(buildXlsxTable(headers, []), /Too many columns/);
});

test("too many data rows is rejected", async () => {
  const rows = Array.from({ length: XLSX_IMPORT_LIMITS.maxRows + 1 }, (_, index) => [`row-${index}`]);
  await rejects(buildXlsxTable(["name"], rows), /Too many rows/);
});

test("a cell longer than the maximum field length is rejected", async () => {
  const workbook = buildXlsxTable(["notes"], [["x".repeat(XLSX_IMPORT_LIMITS.maxCellLength + 1)]]);
  await rejects(workbook, /exceeds the maximum field length/);
});

test("a workbook larger than the byte limit is rejected before the archive is opened", async () => {
  const oversized = new Uint8Array(XLSX_IMPORT_LIMITS.maxFileSizeBytes + 1);
  // Valid zip magic bytes: proves the size check runs before any unzip.
  oversized.set([0x50, 0x4b, 0x03, 0x04], 0);
  await rejects(oversized.buffer, /File is too large/);
});

test("an empty file is rejected", async () => {
  await rejects(new ArrayBuffer(0), /The file is empty/);
});

test("a corrupt archive is rejected cleanly", async () => {
  const workbook = new Uint8Array(buildXlsxTable(["a"], [["1"]]));
  workbook.fill(0xff, workbook.length - 120, workbook.length); // shred the central directory
  await rejects(workbook.buffer, /could not be read as an \.xlsx workbook/);
});

test("a truncated archive is rejected cleanly", async () => {
  const workbook = new Uint8Array(buildXlsxTable(["a"], [["1"]]));
  await rejects(workbook.slice(0, Math.floor(workbook.length / 2)).buffer, /could not be read as an \.xlsx workbook/);
});

test("a file that is not a spreadsheet at all (CSV text renamed .xlsx) is rejected on content, not on its extension", async () => {
  const bytes = new TextEncoder().encode("name,level\nAda,Primary 1\n");
  await rejects(bytes.buffer, /could not be read as an \.xlsx workbook/);
});

test("passing text where binary bytes are required is rejected rather than guessed at", async () => {
  await rejects("name,level\nAda,Primary 1\n", /expects binary file content/);
});

// ---------------------------------------------------------------------------
// Adapter contract and round trip
// ---------------------------------------------------------------------------

test("the adapter descriptor accepts only .xlsx — never .xlsm (macro-enabled) or .xls (legacy binary)", () => {
  assert.deepEqual(XLSX_FORMAT_ADAPTER.extensions, [".xlsx"]);
  assert.equal(XLSX_FORMAT_ADAPTER.binary, true);
  assert.equal(XLSX_FORMAT_ADAPTER.id, "xlsx");
});

test("serialize -> parse round trip preserves every cell as the same canonical string", async () => {
  const headers = ["id", "name", "notes"];
  const rows = [
    { id: "1", name: "Doe, \"Jane\"\nExtra", notes: "" },
    { id: "2", name: "=SUM(A1:A2)", notes: "@risky" },
    { id: 3, name: "numeric id", notes: null },
  ];
  const buffer = await serializeXlsx(headers, rows, "students");
  const parsed = await parseXlsx(buffer);
  assert.deepEqual(parsed.headers, headers);
  assert.deepEqual(parsed.rows, [
    { id: "1", name: "Doe, \"Jane\"\nExtra", notes: "" },
    { id: "2", name: "=SUM(A1:A2)", notes: "@risky" },
    { id: "3", name: "numeric id", notes: "" },
  ]);
});

test("parseImportFile reports an XLSX failure as a bounded structured parseError, never an exception", async () => {
  const result = await parseImportFile(new TextEncoder().encode("not a workbook").buffer, XLSX_FORMAT_ADAPTER, 500);
  assert.ok("parseError" in result);
  assert.ok(result.parseError.length <= 300);
});

test("parseImportFile enforces the shared per-request row cap on XLSX uploads too", async () => {
  const rows = Array.from({ length: 12 }, (_, index) => [`row-${index}`]);
  const result = await parseImportFile(buildXlsxTable(["name"], rows), XLSX_FORMAT_ADAPTER, 10);
  assert.ok("parseError" in result);
  assert.match(result.parseError, /Too many rows/);
});
