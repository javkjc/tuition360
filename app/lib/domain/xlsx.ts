/**
 * Z7 — generic XLSX (Office Open XML spreadsheet) format adapter.
 *
 * Like app/lib/domain/csv.ts this module is format-generic: it knows about
 * headers, cells and workbooks, and nothing about Students, Guardians,
 * Curricula or any other Tuition360 entity. It produces the same canonical
 * `Record<string, string>` rows the CSV adapter produces, so dataset adapters
 * never learn which file format an upload arrived in.
 *
 * Unlike CSV this is not a hand-written parser: XLSX is a zip archive of XML
 * parts and hand-rolling that would be far more attack surface than it saves.
 * `read-excel-file` / `write-excel-file` (same maintainer, MIT, tiny
 * dependency trees, no install scripts, `universal` entry points free of
 * `fs`/`Buffer`/`process` so they run on the Cloudflare Workers edge runtime)
 * are used through their `/universal` exports. Deliberately NOT implemented:
 * macros, formula evaluation, embedded-object extraction, style
 * preservation, multi-sheet merge.
 */
import { readSheet } from "read-excel-file/universal";
import writeXlsxFile from "write-excel-file/universal";

import {
  DATA_EXCHANGE_FORMATS,
  DataExchangeParseError,
  requireBinaryInput,
  type DataExchangeExportRow,
  type DataExchangeFormatAdapter,
  type ParsedTable,
} from "../data-exchange/core";

/**
 * Deliberately the same row/column/cell numbers as `CSV_IMPORT_LIMITS` — a
 * spreadsheet upload is the same operator action whichever button produced
 * the file, so the answer to "how big may an import be" should not change
 * with the extension.
 *
 * `maxFileSizeBytes` is also held at the CSV value even though XLSX is
 * zip-compressed. That is intentional and strictly more conservative: 2 MB of
 * compressed workbook carries far more data than 2 MB of CSV text, so the cap
 * bites earlier, which is what we want for a format whose decompression
 * ratio an attacker controls. The cap is enforced on the raw uploaded bytes
 * *before* any byte is handed to the zip reader, so an oversized
 * archive is never decompressed at all.
 */
export const XLSX_IMPORT_LIMITS = {
  maxFileSizeBytes: 2 * 1024 * 1024,
  maxRows: 2000,
  maxCellLength: 8000,
  maxColumns: 64,
} as const;

/** Excel's own worksheet-name rules: 31 characters, and none of `[]:*?/\`. */
const INVALID_SHEET_NAME_CHARACTERS = /[[\]:*?/\\]/g;
const DEFAULT_SHEET_NAME = "Data";

export function sanitizeWorksheetName(name: string): string {
  const cleaned = name.replace(INVALID_SHEET_NAME_CHARACTERS, " ").replace(/\s+/g, " ").trim().slice(0, 31);
  return cleaned.length > 0 ? cleaned : DEFAULT_SHEET_NAME;
}

/** Renders a finite number without scientific notation for any magnitude an operator would plausibly type into a spreadsheet. */
function formatNumber(value: number): string {
  if (!Number.isFinite(value)) throw new DataExchangeParseError("A cell contains a numeric value that is not a finite number");
  const text = String(value);
  if (!/e/i.test(text)) return text;
  const magnitude = Math.abs(value);
  if (magnitude >= 1e-9 && magnitude < 1e21) {
    return value.toFixed(20).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  }
  return text;
}

/** Dates become a predictable, locale-independent ISO 8601 string — date-only when the cell carries no time-of-day. */
function formatDate(value: Date): string {
  if (Number.isNaN(value.getTime())) throw new DataExchangeParseError("A cell contains an invalid date");
  const iso = value.toISOString();
  const midnight = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
  return midnight ? iso.slice(0, 10) : iso;
}

/**
 * Normalises one workbook cell into the canonical string form every format
 * shares. Booleans are `TRUE`/`FALSE` (Excel's own rendering); an empty or
 * absent cell is `""`; anything the reader could not classify is a rejection
 * rather than a silent `String(value)` coercion.
 */
export function normalizeXlsxCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return formatNumber(value);
  if (value instanceof Date) return formatDate(value);
  throw new DataExchangeParseError("A cell contains a value of an unsupported type");
}

function isBlankRow(cells: readonly string[]): boolean {
  return cells.every((cell) => cell === "");
}

async function readFirstWorksheet(buffer: ArrayBuffer): Promise<unknown[][]> {
  try {
    // `readSheet` with no sheet argument reads the FIRST worksheet only.
    // Other sheets — hidden or not — are never read and never merged.
    const data = await readSheet(buffer);
    return data as unknown[][];
  } catch {
    // Covers a corrupt/truncated zip, a non-XLSX file with an .xlsx name
    // (the reader validates the archive's leading bytes), and malformed
    // worksheet XML. The library's own message is not relayed: it can echo
    // internal file paths.
    throw new DataExchangeParseError("The file could not be read as an .xlsx workbook");
  }
}

/**
 * Parses the first worksheet of an `.xlsx` workbook into canonical rows,
 * enforcing the same size/shape rules the CSV adapter enforces and rejecting
 * every malformed shape explicitly rather than importing a partial result.
 */
export async function parseXlsx(raw: string | ArrayBuffer): Promise<ParsedTable> {
  const buffer = requireBinaryInput(raw, "XLSX");
  if (buffer.byteLength === 0) throw new DataExchangeParseError("The file is empty");
  if (buffer.byteLength > XLSX_IMPORT_LIMITS.maxFileSizeBytes) {
    throw new DataExchangeParseError(`File is too large (${buffer.byteLength} bytes; maximum ${XLSX_IMPORT_LIMITS.maxFileSizeBytes} bytes)`);
  }

  const sheet = await readFirstWorksheet(buffer);

  // Normalise every cell first, then drop fully-blank rows. XLSX has no
  // equivalent of CSV's "blank line" versus "row of empty cells" distinction
  // (a row of empty cells simply has no `<c>` elements), so a fully-blank row
  // is the direct analogue of the blank line csv.ts filters out. A row with
  // any content at all is kept and validated — partial rows are never
  // silently dropped.
  const table = sheet.map((cells) => (Array.isArray(cells) ? cells.map(normalizeXlsxCell) : [])).filter((cells) => !isBlankRow(cells));
  if (table.length === 0) throw new DataExchangeParseError("The first worksheet has no header row");

  const headerRow = table[0];
  if (headerRow.length > XLSX_IMPORT_LIMITS.maxColumns) {
    throw new DataExchangeParseError(`Too many columns (${headerRow.length}; maximum ${XLSX_IMPORT_LIMITS.maxColumns})`);
  }
  const headers = headerRow.map((header) => header.trim());
  if (headers.length === 0 || headers.some((header) => header === "")) {
    throw new DataExchangeParseError("Every column must have a header name");
  }
  const seen = new Set<string>();
  for (const header of headers) {
    if (seen.has(header)) throw new DataExchangeParseError(`Duplicate column header: "${header}"`);
    seen.add(header);
  }

  const dataRows = table.slice(1);
  if (dataRows.length > XLSX_IMPORT_LIMITS.maxRows) {
    throw new DataExchangeParseError(`Too many rows (${dataRows.length}; maximum ${XLSX_IMPORT_LIMITS.maxRows})`);
  }

  const rows = dataRows.map((cells, rowIndex) => {
    if (cells.length > headers.length) {
      throw new DataExchangeParseError(`Row ${rowIndex + 2} has more columns than the header row`);
    }
    const record: Record<string, string> = {};
    headers.forEach((header, columnIndex) => {
      const value = cells[columnIndex] ?? "";
      if (value.length > XLSX_IMPORT_LIMITS.maxCellLength) {
        throw new DataExchangeParseError(`Row ${rowIndex + 2}, column "${header}" exceeds the maximum field length (${XLSX_IMPORT_LIMITS.maxCellLength} characters)`);
      }
      record[header] = value;
    });
    return record;
  });

  return { headers, rows };
}

function exportCellText(value: string | number | boolean | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

/**
 * Serialises rows into a single-worksheet `.xlsx` workbook with deterministic
 * column order.
 *
 * Every cell — header cells included — is written with an explicit
 * `type: String`. That is the formula-injection defence for this format, and
 * it is a structural one rather than a textual one: a string-typed cell is
 * stored as a string part in the sheet XML and can never be evaluated, so a
 * value that happens to begin with `=` opens as the literal text `=…`.
 * Unlike CSV export, the value is deliberately NOT prefixed with an
 * apostrophe: in CSV the leading `'` is consumed by the opening application,
 * but in XLSX it would be stored as part of the cell's actual value and
 * corrupt the data on re-import. See DATA_EXCHANGE_BOUNDARY.md.
 */
export async function serializeXlsx(
  headers: readonly string[],
  rows: ReadonlyArray<DataExchangeExportRow>,
  sheetName: string = DEFAULT_SHEET_NAME,
): Promise<ArrayBuffer> {
  const data = [
    headers.map((header) => ({ value: header, type: String as unknown as StringConstructor })),
    ...rows.map((row) => headers.map((header) => ({ value: exportCellText(row[header]), type: String as unknown as StringConstructor }))),
  ];
  const blob = await writeXlsxFile(data, { sheet: sanitizeWorksheetName(sheetName) }).toBlob();
  return await blob.arrayBuffer();
}

/**
 * Builds an XLSX adapter whose exported workbook carries a readable
 * worksheet name. The name is presentation only — parsing always reads the
 * first worksheet regardless of what it is called.
 */
export function createXlsxFormatAdapter(sheetName: string = DEFAULT_SHEET_NAME): DataExchangeFormatAdapter {
  return {
    ...DATA_EXCHANGE_FORMATS.xlsx,
    parse: parseXlsx,
    serialize: (headers, rows) => serializeXlsx(headers, rows, sheetName),
  };
}

export const XLSX_FORMAT_ADAPTER: DataExchangeFormatAdapter = createXlsxFormatAdapter();
