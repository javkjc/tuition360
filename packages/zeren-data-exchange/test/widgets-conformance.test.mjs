// 7.7 genericity regression test: proves the generic data-exchange core
// accepts a supplied FICTIONAL dataset definition ("widgets") — one that has
// never appeared anywhere in Tuition360 — using at least one real format
// adapter, and that capability resolution is driven entirely by the
// application-supplied registry rather than by any knowledge baked into this
// module. This file imports nothing from Tuition360's app/ or worker/ trees.

import assert from "node:assert/strict";
import test from "node:test";

import {
  isDataExchangeFormatEnabled,
  enabledDataExchangeFormats,
  parseImportFile,
  isImportFileParseError,
  CSV_FORMAT_ADAPTER,
} from "../src/core.ts";
import { resolveFormatAdapter, readDataExchangeUpload, isDataExchangeUploadError } from "../src/formats.ts";

// A neutral registry describing a dataset that does not exist anywhere in
// Tuition360: "widgets" import CSV/JSON, export CSV/XLSX/JSON. A second,
// deliberately unsupported dataset id ("gadgets") is left out of the
// registry entirely to prove an unknown dataset is rejected.
/** @type {import("../src/core.ts").DataExchangeRegistry} */
const NEUTRAL_REGISTRY = {
  widgets: { import: ["csv", "json"], export: ["csv", "xlsx", "json"] },
};

test("a fictional widgets dataset resolves a real format adapter when supplied valid application configuration", () => {
  const adapter = resolveFormatAdapter(NEUTRAL_REGISTRY, "widgets", "import", "csv");
  assert.ok(adapter, "expected the generic core to resolve a CSV adapter for the neutral widgets dataset");
  assert.equal(adapter.id, "csv");
});

test("widgets: CSV round-trip through the generic core produces the same rows back", async () => {
  const headers = ["sku", "label"];
  const rows = [{ sku: "W-1", label: "Left widget" }, { sku: "W-2", label: "Right widget" }];
  const csvText = CSV_FORMAT_ADAPTER.serialize(headers, rows);
  const parsed = await parseImportFile(csvText, CSV_FORMAT_ADAPTER, 100);
  assert.ok(!isImportFileParseError(parsed), "expected the neutral CSV round-trip to parse cleanly");
  assert.deepEqual(parsed.headers, headers);
  assert.deepEqual(parsed.rows, rows);
});

test("widgets: an unsupported dataset is rejected by application configuration, not by the generic core", () => {
  assert.equal(isDataExchangeFormatEnabled(NEUTRAL_REGISTRY, "gadgets", "import", "csv"), false);
  assert.equal(resolveFormatAdapter(NEUTRAL_REGISTRY, "gadgets", "import", "csv"), null);
  assert.deepEqual(enabledDataExchangeFormats(NEUTRAL_REGISTRY, "gadgets", "import"), []);
});

test("widgets: a supported dataset with a supported format resolves", () => {
  assert.equal(isDataExchangeFormatEnabled(NEUTRAL_REGISTRY, "widgets", "export", "xlsx"), true);
  const adapter = resolveFormatAdapter(NEUTRAL_REGISTRY, "widgets", "export", "xlsx");
  assert.ok(adapter);
  assert.equal(adapter.id, "xlsx");
});

test("widgets: a supported dataset with an unsupported format direction rejects", () => {
  // widgets does not support xlsx import (only csv/json), even though it
  // supports xlsx export — proves per-direction, per-format granularity.
  assert.equal(isDataExchangeFormatEnabled(NEUTRAL_REGISTRY, "widgets", "import", "xlsx"), false);
  assert.equal(resolveFormatAdapter(NEUTRAL_REGISTRY, "widgets", "import", "xlsx"), null);
});

test("widgets: readDataExchangeUpload enforces the registry for an unsupported import format", () => {
  const upload = readDataExchangeUpload(NEUTRAL_REGISTRY, { format: "xlsx", content: "irrelevant" }, "widgets");
  assert.ok(isDataExchangeUploadError(upload));
  assert.equal(upload.error, "unsupported_import_format");
});

test("widgets: readDataExchangeUpload succeeds for a registry-enabled import format", () => {
  const upload = readDataExchangeUpload(NEUTRAL_REGISTRY, { format: "csv", content: "sku\nW-1\n" }, "widgets");
  assert.ok(!isDataExchangeUploadError(upload));
  assert.equal(upload.adapter.id, "csv");
});
