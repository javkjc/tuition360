/**
 * @zeren/data-exchange — generic JSON data-exchange format adapter.
 *
 * Format-generic like csv.ts and xlsx.ts: it knows about an envelope, records
 * and canonical string cells, never about any application entity. The
 * dataset id is injected by the caller (see ./formats.ts) purely so the
 * envelope's `dataset` field can be checked/emitted — the adapter does
 * nothing else with it, and it is never compared against a literal dataset
 * name.
 *
 * Envelope:
 *
 *   { "version": 1, "dataset": "<dataset id>", "records": [ { ... }, ... ] }
 *
 * Security notes for this file specifically:
 *
 * - **Prototype pollution.** `JSON.parse` happily produces an *own* property
 *   named `__proto__`, `constructor` or `prototype` on a record object. Those
 *   keys are rejected outright (fail closed) before a canonical row is built,
 *   and rows are assembled with `Object.defineProperty` onto a fresh object
 *   literal so no inherited setter can ever run. Nothing here writes through
 *   a key taken from input into an accumulator with `acc[key] = value`.
 * - **No executable data.** `JSON.parse` cannot produce a function, and this
 *   module uses no `eval`, no `new Function`, no `vm`, and no dynamic import.
 * - **No silent coercion.** A record value that is not a string, finite
 *   number, boolean or null (an array or nested object, say) is rejected with
 *   a clear message rather than stringified to `[object Object]` or dropped.
 */
import {
  DATA_EXCHANGE_FORMATS,
  DataExchangeParseError,
  requireTextInput,
  type DataExchangeExportRow,
  type DataExchangeFormatAdapter,
  type ParsedTable,
} from "./core.js";

/** The one envelope version this adapter reads and writes. */
export const JSON_EXCHANGE_VERSION = 1;

/** Matches CSV/XLSX numbers so "how big may an import be" does not depend on the file extension. */
export const JSON_IMPORT_LIMITS = {
  maxFileSizeBytes: 2 * 1024 * 1024,
  maxRecords: 2000,
  maxFieldLength: 8000,
  maxFields: 64,
} as const;

/**
 * Property names that must never reach an object built from untrusted input.
 * Exact, case-sensitive matches — these are the three names that address a
 * prototype in JavaScript.
 */
export const FORBIDDEN_RECORD_KEYS: readonly string[] = ["__proto__", "constructor", "prototype"];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonicalValue(value: unknown, recordNumber: number, key: string): string {
  if (value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new DataExchangeParseError(`Record ${recordNumber}, field "${key}" is not a finite number`);
    return String(value);
  }
  throw new DataExchangeParseError(`Record ${recordNumber}, field "${key}" must be a string, number, boolean or null`);
}

/**
 * Builds one canonical row from a parsed JSON record. Forbidden keys are
 * rejected (not silently dropped) and every accepted key is installed with
 * `Object.defineProperty` on a fresh literal, so this never invokes a setter
 * and never writes through to any prototype.
 */
function canonicalRecord(record: Record<string, unknown>, recordNumber: number): Record<string, string> {
  const row: Record<string, string> = {};
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_RECORD_KEYS.includes(key)) {
      throw new DataExchangeParseError(`Record ${recordNumber} contains the forbidden property name "${key}"`);
    }
    const value = canonicalValue(Object.getOwnPropertyDescriptor(record, key)?.value, recordNumber, key);
    if (value.length > JSON_IMPORT_LIMITS.maxFieldLength) {
      throw new DataExchangeParseError(`Record ${recordNumber}, field "${key}" exceeds the maximum field length (${JSON_IMPORT_LIMITS.maxFieldLength} characters)`);
    }
    Object.defineProperty(row, key, { value, enumerable: true, writable: true, configurable: true });
  }
  return row;
}

/** Parses the JSON envelope for `datasetId` into canonical rows, rejecting every unexpected shape. */
export function parseJsonExchange(raw: string | ArrayBuffer, datasetId: string): ParsedTable {
  const text = requireTextInput(raw, "JSON");
  if (text.length === 0) throw new DataExchangeParseError("The file is empty");
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > JSON_IMPORT_LIMITS.maxFileSizeBytes) {
    throw new DataExchangeParseError(`File is too large (${bytes} bytes; maximum ${JSON_IMPORT_LIMITS.maxFileSizeBytes} bytes)`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DataExchangeParseError("The file is not valid JSON");
  }

  if (!isPlainObject(parsed)) {
    throw new DataExchangeParseError("The file must contain a JSON object of the shape { version, dataset, records }");
  }
  const envelope = parsed;
  const version = Object.getOwnPropertyDescriptor(envelope, "version")?.value;
  if (version !== JSON_EXCHANGE_VERSION) {
    throw new DataExchangeParseError(`Unsupported "version" (expected ${JSON_EXCHANGE_VERSION})`);
  }
  const dataset = Object.getOwnPropertyDescriptor(envelope, "dataset")?.value;
  if (typeof dataset !== "string") throw new DataExchangeParseError('The "dataset" field is required and must be a string');
  if (dataset !== datasetId) {
    throw new DataExchangeParseError(`This file is for the "${dataset}" dataset, but it is being imported into "${datasetId}"`);
  }
  const records = Object.getOwnPropertyDescriptor(envelope, "records")?.value;
  if (!Array.isArray(records)) throw new DataExchangeParseError('The "records" field is required and must be an array');
  if (records.length > JSON_IMPORT_LIMITS.maxRecords) {
    throw new DataExchangeParseError(`Too many records (${records.length}; maximum ${JSON_IMPORT_LIMITS.maxRecords})`);
  }

  const partialRows: Record<string, string>[] = [];
  const headers: string[] = [];
  records.forEach((record, index) => {
    const recordNumber = index + 1;
    if (!isPlainObject(record)) throw new DataExchangeParseError(`Record ${recordNumber} must be a JSON object`);
    const row = canonicalRecord(record, recordNumber);
    for (const key of Object.keys(row)) {
      if (!headers.includes(key)) headers.push(key);
    }
    if (headers.length > JSON_IMPORT_LIMITS.maxFields) {
      throw new DataExchangeParseError(`Too many fields (${headers.length}; maximum ${JSON_IMPORT_LIMITS.maxFields})`);
    }
    partialRows.push(row);
  });

  // Square the rows off against the union of field names so a JSON import
  // produces exactly the shape a CSV or XLSX import of the same records
  // produces: every row carries every header, missing fields as "".
  const rows = partialRows.map((row) => {
    const complete: Record<string, string> = {};
    for (const header of headers) {
      Object.defineProperty(complete, header, {
        value: Object.prototype.hasOwnProperty.call(row, header) ? row[header] : "",
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return complete;
  });

  return { headers, rows };
}

/**
 * Serialises rows into the envelope, deterministically: `records` in input
 * order, each record's keys in header order, `version` and `dataset` always
 * present. Values are emitted as canonical strings (the exact strings a
 * re-import produces), which is what makes export → re-import an identity for
 * every format.
 *
 * Spreadsheet formula-injection neutralisation is deliberately NOT applied
 * here. It would be meaningless — a JSON file is not opened by a spreadsheet
 * application, and prefixing values with `'` would corrupt a machine-readable
 * interchange file. The protection lives where it matters, in the CSV and
 * XLSX serialisers.
 */
export function serializeJsonExchange(
  headers: readonly string[],
  rows: ReadonlyArray<DataExchangeExportRow>,
  datasetId: string,
): string {
  const records = rows.map((row) => {
    const record: Record<string, string> = {};
    for (const header of headers) {
      const value = row[header];
      record[header] = value === null || value === undefined ? "" : String(value);
    }
    return record;
  });
  return `${JSON.stringify({ version: JSON_EXCHANGE_VERSION, dataset: datasetId, records }, null, 2)}\n`;
}

export function createJsonFormatAdapter(datasetId: string): DataExchangeFormatAdapter {
  return {
    ...DATA_EXCHANGE_FORMATS.json,
    parse: (raw) => parseJsonExchange(raw, datasetId),
    serialize: (headers, rows) => serializeJsonExchange(headers, rows, datasetId),
  };
}
