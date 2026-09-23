import assert from "node:assert/strict";
import test from "node:test";

import { CSV_IMPORT_LIMITS, CsvParseError, neutralizeCsvFormula, parseCsv, stringifyCsv } from "../packages/zeren-data-exchange/src/csv.ts";

test("parseCsv: simple well-formed CSV", () => {
  const result = parseCsv("name,age\nAda,30\nGrace,85\n");
  assert.deepEqual(result.headers, ["name", "age"]);
  assert.deepEqual(result.rows, [{ name: "Ada", age: "30" }, { name: "Grace", age: "85" }]);
});

test("parseCsv: quoted fields may contain commas, newlines, and escaped quotes", () => {
  const result = parseCsv('name,note\n"Ada, Lovelace","Said ""hello"" then\nleft"\n');
  assert.deepEqual(result.rows, [{ name: "Ada, Lovelace", note: 'Said "hello" then\nleft' }]);
});

test("parseCsv: strips a UTF-8 BOM", () => {
  const result = parseCsv("﻿name\nAda\n");
  assert.deepEqual(result.headers, ["name"]);
});

test("parseCsv: handles CRLF and bare LF line endings the same way", () => {
  const crlf = parseCsv("name,age\r\nAda,30\r\n");
  const lf = parseCsv("name,age\nAda,30\n");
  assert.deepEqual(crlf.rows, lf.rows);
});

test("parseCsv: a short row pads missing trailing cells to empty string", () => {
  const result = parseCsv("name,age,city\nAda,30\n");
  assert.deepEqual(result.rows, [{ name: "Ada", age: "30", city: "" }]);
});

test("parseCsv: Unicode content round-trips correctly", () => {
  const result = parseCsv("name,note\n张三,学校安全😀\n");
  assert.deepEqual(result.rows, [{ name: "张三", note: "学校安全😀" }]);
});

test("parseCsv: rejects an empty file", () => {
  assert.throws(() => parseCsv(""), CsvParseError);
});

test("parseCsv: rejects malformed CSV — an unterminated quoted field", () => {
  assert.throws(() => parseCsv('name\n"Ada\n'), /Unterminated quoted field/);
});

test("parseCsv: rejects a row with more columns than the header", () => {
  assert.throws(() => parseCsv("name,age\nAda,30,extra\n"), /more columns/);
});

test("parseCsv: rejects duplicate column headers", () => {
  assert.throws(() => parseCsv("name,name\nAda,Lovelace\n"), /Duplicate column header/);
});

test("parseCsv: rejects a blank header cell", () => {
  assert.throws(() => parseCsv("name,\nAda,30\n"), /header/);
});

test("parseCsv: rejects a file over the row limit", () => {
  const rows = Array.from({ length: CSV_IMPORT_LIMITS.maxRows + 1 }, (_, index) => `row${index}`).join("\n");
  assert.throws(() => parseCsv(`name\n${rows}\n`), /Too many rows/);
});

test("parseCsv: rejects a file over the column limit", () => {
  const headers = Array.from({ length: CSV_IMPORT_LIMITS.maxColumns + 1 }, (_, index) => `col${index}`).join(",");
  assert.throws(() => parseCsv(`${headers}\n`), /Too many columns/);
});

test("parseCsv: rejects an oversized individual field", () => {
  const oversized = "x".repeat(CSV_IMPORT_LIMITS.maxCellLength + 1);
  assert.throws(() => parseCsv(`name\n${oversized}\n`), /exceeds the maximum field length/);
});

test("parseCsv: rejects a file over the byte size limit", () => {
  const huge = "x".repeat(CSV_IMPORT_LIMITS.maxFileSizeBytes + 1);
  assert.throws(() => parseCsv(`name\n${huge.slice(0, 10)}\n${huge}`), /too large/);
});

test("parseCsv: rejects invalid UTF-8 (replacement characters from a bad decode)", () => {
  assert.throws(() => parseCsv("name\n�broken\n"), /not valid UTF-8/);
});

test("parseCsv: formula-like spreadsheet input is parsed as plain text, not executed (parsing never evaluates)", () => {
  const result = parseCsv('name,formula\nAda,"=1+1"\n');
  assert.deepEqual(result.rows, [{ name: "Ada", formula: "=1+1" }]);
});

// ---------------------------------------------------------------------------
// Export: stringifyCsv / CSV-injection neutralization
// ---------------------------------------------------------------------------

test("neutralizeCsvFormula prefixes a leading apostrophe for every recognised formula-trigger character", () => {
  for (const prefix of ["=", "+", "-", "@", "\t", "\r"]) {
    assert.equal(neutralizeCsvFormula(`${prefix}cmd`), `'${prefix}cmd`);
  }
  assert.equal(neutralizeCsvFormula("Ada Lovelace"), "Ada Lovelace", "ordinary text is left untouched");
});

test("stringifyCsv: deterministic header order and correct escaping of commas/quotes/newlines", () => {
  const csv = stringifyCsv(["name", "note"], [{ name: "Ada, Lovelace", note: 'She said "hi"\nbye' }]);
  assert.equal(csv, 'name,note\r\n"Ada, Lovelace","She said ""hi""\nbye"\r\n');
});

test("stringifyCsv: neutralises a formula-injection payload in an exported cell", () => {
  const csv = stringifyCsv(["name"], [{ name: "=HYPERLINK(\"http://evil.example\")" }]);
  const parsed = parseCsv(csv);
  assert.equal(parsed.rows[0].name, "'=HYPERLINK(\"http://evil.example\")");
});

test("stringifyCsv: null/undefined values export as an empty cell", () => {
  const csv = stringifyCsv(["name", "notes"], [{ name: "Ada", notes: null }]);
  assert.equal(csv, "name,notes\r\nAda,\r\n");
});

test("stringifyCsv round-trips through parseCsv for arbitrary-looking data", () => {
  const rows = [
    { name: "Ada, Lovelace", note: "line1\nline2" },
    { name: '"Quoted" Name', note: "=cmd|calc" },
  ];
  const csv = stringifyCsv(["name", "note"], rows);
  const parsed = parseCsv(csv);
  assert.equal(parsed.rows[0].name, "Ada, Lovelace");
  assert.equal(parsed.rows[0].note, "line1\nline2");
  assert.equal(parsed.rows[1].name, '"Quoted" Name');
  assert.equal(parsed.rows[1].note, "'=cmd|calc", "the neutralized leading apostrophe round-trips as literal text");
});
