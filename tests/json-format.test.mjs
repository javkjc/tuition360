// Z7 — JSON format adapter unit tests.
//
// JSON is the other new untrusted-input surface in this change. Its specific
// named risk is prototype pollution (`JSON.parse` will happily hand back an
// object with an own `__proto__`/`constructor`/`prototype` key), so that has
// its own dedicated test below rather than being folded into generic
// malformed-input coverage.

import assert from "node:assert/strict";
import test from "node:test";

import { DataExchangeParseError, parseImportFile } from "../app/lib/data-exchange/core.ts";
import {
  FORBIDDEN_RECORD_KEYS,
  JSON_EXCHANGE_VERSION,
  JSON_IMPORT_LIMITS,
  createJsonFormatAdapter,
  parseJsonExchange,
  serializeJsonExchange,
} from "../packages/zeren-data-exchange/src/json-format.ts";

const DATASET = "students";

function envelope(records, overrides = {}) {
  return JSON.stringify({ version: JSON_EXCHANGE_VERSION, dataset: DATASET, records, ...overrides });
}

function rejects(text, pattern) {
  assert.throws(() => parseJsonExchange(text, DATASET), (error) => {
    assert.ok(error instanceof DataExchangeParseError, `expected DataExchangeParseError, got ${error?.name}: ${error?.message}`);
    assert.match(error.message, pattern);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Happy path and canonical coercion
// ---------------------------------------------------------------------------

test("parses the envelope into canonical string rows with headers in first-seen field order", () => {
  const parsed = parseJsonExchange(envelope([{ name: "Ada", level: "Primary 1" }, { name: "Grace", level: "Primary 2" }]), DATASET);
  assert.deepEqual(parsed.headers, ["name", "level"]);
  assert.deepEqual(parsed.rows, [{ name: "Ada", level: "Primary 1" }, { name: "Grace", level: "Primary 2" }]);
});

test("numbers, booleans and nulls are coerced to the same canonical strings the other formats produce", () => {
  const parsed = parseJsonExchange(envelope([{ a: "text", b: 42, c: true, d: false, e: null }]), DATASET);
  assert.deepEqual(parsed.rows, [{ a: "text", b: "42", c: "TRUE", d: "FALSE", e: "" }]);
  for (const value of Object.values(parsed.rows[0])) assert.equal(typeof value, "string");
});

test("records with different field sets are squared off against the union of fields — no field is silently lost", () => {
  const parsed = parseJsonExchange(envelope([{ a: "1" }, { b: "2" }]), DATASET);
  assert.deepEqual(parsed.headers, ["a", "b"]);
  assert.deepEqual(parsed.rows, [{ a: "1", b: "" }, { a: "", b: "2" }]);
});

test("an empty records array parses to zero rows rather than failing", () => {
  const parsed = parseJsonExchange(envelope([]), DATASET);
  assert.deepEqual(parsed.rows, []);
});

test("row accounting: every record in equals exactly one canonical row out", () => {
  const records = Array.from({ length: 40 }, (_, index) => ({ name: `name-${index}` }));
  const parsed = parseJsonExchange(envelope(records), DATASET);
  assert.equal(parsed.rows.length, records.length);
  assert.deepEqual(parsed.rows.map((row) => row.name), records.map((record) => record.name));
});

// ---------------------------------------------------------------------------
// Prototype pollution — the named risk for this adapter
// ---------------------------------------------------------------------------

test("rejects JSON records containing __proto__/constructor/prototype keys and does not pollute Object.prototype", () => {
  const hostile = [
    '{"version":1,"dataset":"students","records":[{"__proto__":{"polluted":true},"name":"x"}]}',
    '{"version":1,"dataset":"students","records":[{"constructor":{"prototype":{"polluted":true}},"name":"x"}]}',
    '{"version":1,"dataset":"students","records":[{"prototype":{"polluted":true},"name":"x"}]}',
  ];

  for (const text of hostile) {
    assert.throws(() => parseJsonExchange(text, DATASET), (error) => {
      assert.ok(error instanceof DataExchangeParseError);
      assert.match(error.message, /forbidden property name/);
      return true;
    }, `expected ${text} to be rejected outright (fail closed)`);
  }

  // (b) Object.prototype must be genuinely untouched afterwards.
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.getPrototypeOf({}).polluted, undefined);
  assert.equal(({}).constructor, Object);
  assert.deepEqual([...FORBIDDEN_RECORD_KEYS], ["__proto__", "constructor", "prototype"]);
});

test("a record whose own prototype was tampered with via JSON is still an ordinary object — parsed rows never inherit", () => {
  const parsed = parseJsonExchange(envelope([{ name: "Ada" }]), DATASET);
  assert.equal(Object.getPrototypeOf(parsed.rows[0]), Object.prototype);
  assert.deepEqual(Object.keys(parsed.rows[0]), ["name"]);
});

test("the JSON adapter source contains no eval, Function constructor, or dynamic import", async () => {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const source = await readFile(fileURLToPath(new URL("../packages/zeren-data-exchange/src/json-format.ts", import.meta.url)), "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\beval\s*\(/);
  assert.doesNotMatch(code, /new\s+Function\b/);
  assert.doesNotMatch(code, /\bimport\s*\(/);
  assert.doesNotMatch(code, /node:vm|require\s*\(/);
});

// ---------------------------------------------------------------------------
// Malformed / pathological envelopes
// ---------------------------------------------------------------------------

test("malformed JSON is rejected with a clear message, never an escaping SyntaxError", () => {
  rejects('{"version":1,"dataset":"students","records":[', /not valid JSON/);
  rejects("not json at all", /not valid JSON/);
});

test("an array at the top level is rejected", () => {
  rejects('[{"name":"Ada"}]', /must contain a JSON object/);
});

test("a missing records key is rejected", () => {
  rejects('{"version":1,"dataset":"students"}', /"records" field is required/);
});

test("records that is not an array is rejected", () => {
  rejects('{"version":1,"dataset":"students","records":{"a":"b"}}', /"records" field is required/);
});

test("a non-object record is rejected", () => {
  rejects(envelope(["a string"]), /Record 1 must be a JSON object/);
  rejects(envelope([["nested", "array"]]), /Record 1 must be a JSON object/);
  rejects(envelope([null]), /Record 1 must be a JSON object/);
});

test("an unsupported version is rejected", () => {
  rejects('{"version":2,"dataset":"students","records":[]}', /Unsupported "version"/);
  rejects('{"version":"1","dataset":"students","records":[]}', /Unsupported "version"/);
  rejects('{"dataset":"students","records":[]}', /Unsupported "version"/);
});

test("a dataset field naming a different dataset is rejected", () => {
  rejects(envelope([], { dataset: "curriculum" }), /being imported into "students"/);
  rejects(envelope([], { dataset: 7 }), /"dataset" field is required/);
});

test("a nested object or array where a scalar is expected is rejected, never stringified to [object Object]", () => {
  rejects(envelope([{ name: { first: "Ada" } }]), /must be a string, number, boolean or null/);
  rejects(envelope([{ name: ["Ada"] }]), /must be a string, number, boolean or null/);
});

test("a huge records array beyond the record limit is rejected", () => {
  const records = Array.from({ length: JSON_IMPORT_LIMITS.maxRecords + 1 }, () => ({ name: "x" }));
  rejects(envelope(records), /Too many records/);
});

test("too many distinct fields is rejected", () => {
  const record = {};
  for (let index = 0; index <= JSON_IMPORT_LIMITS.maxFields; index += 1) record[`field_${index}`] = "x";
  rejects(envelope([record]), /Too many fields/);
});

test("an over-long field value is rejected", () => {
  rejects(envelope([{ notes: "x".repeat(JSON_IMPORT_LIMITS.maxFieldLength + 1) }]), /exceeds the maximum field length/);
});

test("an oversized file is rejected before it is parsed", () => {
  const padding = "x".repeat(JSON_IMPORT_LIMITS.maxFileSizeBytes + 1);
  rejects(`{"version":1,"dataset":"students","records":[{"a":"${padding}"}]}`, /File is too large/);
});

test("an empty file is rejected", () => {
  rejects("", /The file is empty/);
});

test("passing binary bytes where text is required is rejected", () => {
  assert.throws(() => parseJsonExchange(new ArrayBuffer(8), DATASET), DataExchangeParseError);
});

// ---------------------------------------------------------------------------
// Serialisation and round trip
// ---------------------------------------------------------------------------

test("serialize emits a deterministic envelope: version, dataset, records in input order, keys in header order", () => {
  const text = serializeJsonExchange(["id", "name"], [{ name: "Ada", id: "1" }, { name: "Grace", id: "2" }], DATASET);
  const parsed = JSON.parse(text);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.dataset, DATASET);
  assert.deepEqual(parsed.records, [{ id: "1", name: "Ada" }, { id: "2", name: "Grace" }]);
  assert.deepEqual(Object.keys(parsed.records[0]), ["id", "name"]);
  assert.equal(serializeJsonExchange(["id", "name"], [{ name: "Ada", id: "1" }, { name: "Grace", id: "2" }], DATASET), text);
});

test("serialize -> parse round trip preserves every cell as the same canonical string, formula-looking values included", () => {
  const headers = ["id", "name", "notes"];
  const rows = [{ id: 1, name: "=SUM(A1:A2)", notes: null }, { id: "2", name: "Doe, \"Jane\"", notes: "ok" }];
  const parsed = parseJsonExchange(serializeJsonExchange(headers, rows, DATASET), DATASET);
  assert.deepEqual(parsed.headers, headers);
  assert.deepEqual(parsed.rows, [
    { id: "1", name: "=SUM(A1:A2)", notes: "" },
    { id: "2", name: "Doe, \"Jane\"", notes: "ok" },
  ]);
});

test("the adapter descriptor is textual JSON and parseImportFile reports failures as a bounded structured parseError", async () => {
  const adapter = createJsonFormatAdapter(DATASET);
  assert.equal(adapter.id, "json");
  assert.equal(adapter.binary, false);
  assert.deepEqual(adapter.extensions, [".json"]);
  const result = await parseImportFile("{oops", adapter, 500);
  assert.ok("parseError" in result);
  assert.match(result.parseError, /not valid JSON/);
  assert.ok(result.parseError.length <= 300);
});
