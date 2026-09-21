/**
 * Z4 — generic data-exchange core.
 *
 * This module is the GENERIC CORE of the import/export pipeline: file-format
 * parsing/serialisation and the size/shape limits that apply to any tabular
 * upload, regardless of which entity the rows describe. It must never import
 * or reference a Tuition360 domain concept (Student, Guardian, Curriculum,
 * Lesson, Enrolment, Review, Report) — those live in dataset adapters
 * (e.g. app/lib/domain/student-import.ts, app/lib/domain/curriculum-import.ts)
 * and in the worker handlers that wire a dataset adapter to a repository and
 * an HTTP route. See docs/implementation/DATA_EXCHANGE_BOUNDARY.md for the
 * full layering write-up.
 */
import { CsvParseError, parseCsv, stringifyCsv } from "../domain/csv";

/**
 * A format adapter knows how to turn raw file bytes into rows-keyed-by-header
 * and back, for one file format. CSV is the only real adapter today (see
 * app/lib/domain/csv.ts for the RFC 4180 implementation this wraps) — the
 * type exists so a second format (e.g. XLSX/JSON) could be added later
 * without changing dataset validation, preview, execution, or result
 * handling, all of which are written against this interface rather than
 * against CSV specifically.
 */
export interface DataExchangeFormatAdapter {
  readonly id: string;
  readonly extensions: readonly string[];
  readonly mimeType: string;
  parse(rawText: string): { readonly headers: readonly string[]; readonly rows: ReadonlyArray<Readonly<Record<string, string>>> };
  serialize(headers: readonly string[], rows: ReadonlyArray<Readonly<Record<string, string | number | boolean | null>>>): string;
}

export const CSV_FORMAT_ADAPTER: DataExchangeFormatAdapter = {
  id: "csv",
  extensions: ["csv"],
  mimeType: "text/csv; charset=utf-8",
  parse: parseCsv,
  serialize: stringifyCsv,
};

export interface ParsedImportFile {
  readonly headers: readonly string[];
  readonly rows: ReadonlyArray<Readonly<Record<string, string>>>;
}

export interface ImportFileParseError {
  readonly parseError: string;
}

/**
 * Parses an uploaded file through the given format adapter and enforces the
 * one limit every dataset needs (a maximum row count for a single import) —
 * the format-specific size/column/cell limits (2.4.2 in the CSV adapter)
 * already run inside `parse()`. Shared by every dataset's preview and commit
 * handlers so "how many rows is too many for one request" and "what does a
 * malformed file report as" stay consistent across datasets rather than
 * being reimplemented per entity.
 */
export function parseImportFile(rawText: string, format: DataExchangeFormatAdapter, maxRows: number): ParsedImportFile | ImportFileParseError {
  let parsed: { readonly headers: readonly string[]; readonly rows: ReadonlyArray<Readonly<Record<string, string>>> };
  try {
    parsed = format.parse(rawText);
  } catch (error: unknown) {
    return { parseError: error instanceof CsvParseError ? error.message : "The file could not be parsed" };
  }
  if (parsed.rows.length > maxRows) {
    return { parseError: `Too many rows (${parsed.rows.length}; maximum ${maxRows} per import)` };
  }
  return parsed;
}

export function isImportFileParseError(value: ParsedImportFile | ImportFileParseError): value is ImportFileParseError {
  return "parseError" in value;
}

/** Counts row outcomes by their `status` field — the summary object every dataset's preview/commit response includes alongside its per-row detail. */
export function countByStatus<TStatus extends string>(rows: ReadonlyArray<{ readonly status: TStatus }>, statuses: readonly TStatus[]): Record<TStatus, number> {
  const counts = Object.fromEntries(statuses.map((status) => [status, 0])) as Record<TStatus, number>;
  for (const row of rows) counts[row.status] += 1;
  return counts;
}

/**
 * The capability registry (Z4.5): which formats each dataset supports for
 * import/export today. CSV is the only real format, so every entry below is
 * `["csv"]` — this is not a plugin runtime, just an explicit table so a
 * future format could be enabled per dataset without scattering
 * `if (format === "csv")` conditionals through route handlers.
 */
export type DataExchangeCapabilities = Readonly<{ readonly import: readonly string[]; readonly export: readonly string[] }>;
export type DataExchangeRegistry = Readonly<Record<string, DataExchangeCapabilities>>;
