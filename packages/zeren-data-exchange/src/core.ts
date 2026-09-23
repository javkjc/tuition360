/**
 * @zeren/data-exchange — generic data-exchange core.
 *
 * This module is the GENERIC CORE of a tabular import/export pipeline: the
 * file-format adapter contract, the format descriptor table, the capability
 * resolution functions, and the size/shape limits that apply to any tabular
 * upload, regardless of which entity the rows describe. It must never import
 * or reference an application-specific domain concept, and it holds no
 * application dataset identities of its own — the consuming application
 * supplies its own dataset/capability registry (a `DataExchangeRegistry`) to
 * every capability-resolution function below.
 *
 * It also deliberately imports no format implementation other than the
 * dependency-free CSV one: the XLSX and JSON adapters are resolved through
 * `./formats` so that client bundles can read format metadata and resolve
 * capabilities from here without pulling the spreadsheet libraries into the
 * browser.
 */
import { CsvParseError, parseCsv, stringifyCsv } from "./csv.js";

/**
 * The single error shape every format adapter throws for "this file is not
 * valid input". `parseImportFile` catches exactly this, so adding a format
 * never means adding another `instanceof` branch to the shared parse path —
 * and anything else escaping an adapter is reported as an opaque, bounded
 * message rather than leaking an internal error string to the client.
 */
export class DataExchangeParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataExchangeParseError";
  }
}

/** Longest parse-error message relayed to a client — keeps a hostile file from ballooning the error response. */
export const MAX_PARSE_ERROR_MESSAGE_LENGTH = 300;

export function boundedParseErrorMessage(message: string): string {
  const single = message.replace(/\s+/g, " ").trim();
  return single.length > MAX_PARSE_ERROR_MESSAGE_LENGTH ? `${single.slice(0, MAX_PARSE_ERROR_MESSAGE_LENGTH - 1)}…` : single;
}

/**
 * Everything about a format that a *client* may need (labels, extensions,
 * MIME type, whether the bytes are binary) with none of the parsing code.
 * A UI panel renders its format picker from this table; the adapters in
 * `./formats` spread the matching descriptor so the two can never drift.
 */
export interface DataExchangeFormatDescriptor {
  readonly id: string;
  readonly label: string;
  /** Accepted/produced file extensions, leading dot included — also the `accept` attribute of the upload input. */
  readonly extensions: readonly string[];
  readonly mimeType: string;
  /** true = the adapter consumes/produces an `ArrayBuffer`; false = a `string`. */
  readonly binary: boolean;
}

/**
 * FORMAT REGISTRY — generic. These three formats (and their extensions/MIME
 * types) are a property of the data-exchange module itself, not of any
 * consuming application, so they may safely stay inline here. Contrast with
 * `DataExchangeRegistry` below, which is DATASET registry — application-owned
 * and never hard-coded in this module.
 */
export const DATA_EXCHANGE_FORMATS: Readonly<Record<string, DataExchangeFormatDescriptor>> = {
  csv: { id: "csv", label: "CSV", extensions: [".csv"], mimeType: "text/csv; charset=utf-8", binary: false },
  xlsx: {
    id: "xlsx",
    label: "Excel (.xlsx)",
    // Deliberately only `.xlsx`: `.xlsm` is the macro-enabled variant and
    // `.xls` is the legacy binary format needing a different parser. Neither
    // is accepted — see ./xlsx.ts.
    extensions: [".xlsx"],
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    binary: true,
  },
  json: { id: "json", label: "JSON", extensions: [".json"], mimeType: "application/json; charset=utf-8", binary: false },
};

export type ParsedTable = {
  readonly headers: readonly string[];
  /** Canonical rows are ALWAYS string-valued, whatever the source format. */
  readonly rows: ReadonlyArray<Readonly<Record<string, string>>>;
};

export type DataExchangeExportRow = Readonly<Record<string, string | number | boolean | null>>;

/**
 * A format adapter turns raw file content into rows-keyed-by-header and back,
 * for one file format. Parsing and serialisation may be asynchronous (the
 * XLSX adapter unzips and re-zips a workbook) and may be binary or textual,
 * but the *canonical* parsed row shape is identical for every format:
 * `Record<string, string>`. Cell-type normalisation (numbers, dates,
 * booleans) happens inside the adapter, so a dataset adapter never learns
 * which format an upload arrived in — and a format never learns which
 * dataset it is carrying.
 */
export interface DataExchangeFormatAdapter extends DataExchangeFormatDescriptor {
  parse(raw: string | ArrayBuffer): ParsedTable | Promise<ParsedTable>;
  serialize(headers: readonly string[], rows: ReadonlyArray<DataExchangeExportRow>): string | ArrayBuffer | Promise<string | ArrayBuffer>;
}

/** Narrows adapter input for a text format, rejecting a mis-declared binary payload rather than stringifying bytes. */
export function requireTextInput(raw: string | ArrayBuffer, label: string): string {
  if (typeof raw !== "string") throw new DataExchangeParseError(`${label} import expects text file content`);
  return raw;
}

/** Narrows adapter input for a binary format, rejecting text rather than guessing an encoding. */
export function requireBinaryInput(raw: string | ArrayBuffer, label: string): ArrayBuffer {
  if (typeof raw === "string") throw new DataExchangeParseError(`${label} import expects binary file content`);
  return raw;
}

export const CSV_FORMAT_ADAPTER: DataExchangeFormatAdapter = {
  ...DATA_EXCHANGE_FORMATS.csv,
  parse(raw: string | ArrayBuffer): ParsedTable {
    try {
      return parseCsv(requireTextInput(raw, "CSV"));
    } catch (error: unknown) {
      // ./csv.ts is the lower layer and does not know this module exists
      // (importing it back would be a cycle), so its own error type is
      // translated here into the one shared shape.
      throw error instanceof CsvParseError ? new DataExchangeParseError(error.message) : error;
    }
  },
  serialize: (headers, rows) => stringifyCsv(headers, rows),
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
 * the format-specific size/column/cell limits already run inside `parse()`.
 * Shared by every dataset's preview and commit handlers so "how many rows is
 * too many for one request" and "what does a malformed file report as" stay
 * consistent across datasets and across formats rather than being
 * reimplemented per entity or per file type.
 */
export async function parseImportFile(
  raw: string | ArrayBuffer,
  format: DataExchangeFormatAdapter,
  maxRows: number,
): Promise<ParsedImportFile | ImportFileParseError> {
  let parsed: ParsedTable;
  try {
    parsed = await format.parse(raw);
  } catch (error: unknown) {
    return {
      parseError: error instanceof DataExchangeParseError
        ? boundedParseErrorMessage(error.message)
        : "The file could not be parsed",
    };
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
 * DATASET REGISTRY — application-owned, supplied explicitly. Which formats a
 * given dataset supports in each direction is a property of the *consuming
 * application*, never of this generic module: any application dataset must
 * be able to use every function below by supplying its own
 * `DataExchangeRegistry`. Nothing in this file inspects a dataset id —
 * dataset ids are opaque keys, looked up in the registry the caller
 * supplies — this module treats every dataset id identically, whatever the
 * caller happens to have named its datasets.
 */
export type DataExchangeDirection = "import" | "export";
export type DataExchangeCapabilities = Readonly<{ readonly import: readonly string[]; readonly export: readonly string[] }>;
export type DataExchangeRegistry = Readonly<Record<string, DataExchangeCapabilities>>;

function lookupCapabilities(registry: DataExchangeRegistry, dataset: string): DataExchangeCapabilities | undefined {
  return Object.prototype.hasOwnProperty.call(registry, dataset) ? registry[dataset] : undefined;
}

/** Whether `dataset` accepts/produces `formatId` in `direction`, per the supplied registry. The single authority for both a UI and route guards, given an explicit registry. */
export function isDataExchangeFormatEnabled(registry: DataExchangeRegistry, dataset: string, direction: DataExchangeDirection, formatId: string): boolean {
  const capabilities = lookupCapabilities(registry, dataset);
  if (!capabilities) return false;
  return capabilities[direction].includes(formatId);
}

/** The format descriptors enabled for a dataset/direction in the supplied registry — what a UI renders its picker from. */
export function enabledDataExchangeFormats(registry: DataExchangeRegistry, dataset: string, direction: DataExchangeDirection): readonly DataExchangeFormatDescriptor[] {
  const capabilities = lookupCapabilities(registry, dataset);
  if (!capabilities) return [];
  return capabilities[direction]
    .map((formatId) => DATA_EXCHANGE_FORMATS[formatId])
    .filter((descriptor): descriptor is DataExchangeFormatDescriptor => descriptor !== undefined);
}
