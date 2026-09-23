/**
 * Minimal, dependency-free RFC 4180 CSV parser/stringifier shared by the
 * import and export pipelines. Hand-written rather than pulling in a
 * third-party package: the surface is small (comma-separated, double-quote
 * escaping, CRLF/LF), and this is the first time this codebase parses
 * untrusted file content, so keeping the parse path fully auditable here
 * matters more than saving a few dozen lines.
 */

export const CSV_IMPORT_LIMITS = {
  /** Bytes. Generous for a spreadsheet export, small enough to bound worker memory/CPU per request. */
  maxFileSizeBytes: 2 * 1024 * 1024,
  /** Data rows, excluding the header. */
  maxRows: 2000,
  /** A single cell longer than this is almost certainly not real tabular data. */
  maxCellLength: 8000,
  maxColumns: 64,
} as const;

export class CsvParseError extends Error {}

export interface ParsedCsv {
  readonly headers: readonly string[];
  /** One object per data row, keyed by header. Missing trailing cells become "". */
  readonly rows: ReadonlyArray<Readonly<Record<string, string>>>;
}

/** Strips a UTF-8 BOM if present — common from Excel-exported CSVs. */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Parses raw CSV text into rows of cells, honoring RFC 4180 quoting (quoted fields may contain commas, newlines, and escaped `""`). */
function parseCells(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let index = 0;
  const length = text.length;

  while (index < length) {
    const char = text[index];
    if (inQuotes) {
      if (char === "\"") {
        if (text[index + 1] === "\"") {
          cell += "\"";
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      cell += char;
      index += 1;
      continue;
    }
    if (char === "\"" && cell === "") {
      // A quote only opens a quoted field when it is the field's very first
      // character (RFC 4180) — a bare quote appearing mid-field (e.g. a
      // literal `"` inside otherwise-unquoted text) is not a delimiter.
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === ",") {
      row.push(cell);
      cell = "";
      index += 1;
      continue;
    }
    if (char === "\r") {
      index += 1;
      continue;
    }
    if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      index += 1;
      continue;
    }
    cell += char;
    index += 1;
  }
  if (inQuotes) throw new CsvParseError("Unterminated quoted field");
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Parses a full CSV document, enforcing the shared size/shape limits so a
 * hostile or malformed upload fails fast and legibly rather than exhausting
 * worker memory or producing a confusing partial result.
 */
export function parseCsv(rawText: string): ParsedCsv {
  if (rawText.length === 0) throw new CsvParseError("The file is empty");
  const bytes = new TextEncoder().encode(rawText).length;
  if (bytes > CSV_IMPORT_LIMITS.maxFileSizeBytes) {
    throw new CsvParseError(`File is too large (${bytes} bytes; maximum ${CSV_IMPORT_LIMITS.maxFileSizeBytes} bytes)`);
  }
  // Replacement-character presence signals content that was not valid UTF-8
  // once decoded (TextDecoder with fatal:false substitutes U+FFFD) — reject
  // rather than silently importing mangled text.
  const text = stripBom(rawText);
  if (text.includes("�")) throw new CsvParseError("File is not valid UTF-8 text");

  const table = parseCells(text).filter((cells) => !(cells.length === 1 && cells[0] === ""));
  if (table.length === 0) throw new CsvParseError("The file has no header row");
  const headerRow = table[0];
  if (headerRow.length > CSV_IMPORT_LIMITS.maxColumns) {
    throw new CsvParseError(`Too many columns (${headerRow.length}; maximum ${CSV_IMPORT_LIMITS.maxColumns})`);
  }
  const headers = headerRow.map((header) => header.trim());
  if (headers.some((header) => header === "")) throw new CsvParseError("Every column must have a header name");
  const seen = new Set<string>();
  for (const header of headers) {
    if (seen.has(header)) throw new CsvParseError(`Duplicate column header: "${header}"`);
    seen.add(header);
  }

  const dataRows = table.slice(1);
  if (dataRows.length > CSV_IMPORT_LIMITS.maxRows) {
    throw new CsvParseError(`Too many rows (${dataRows.length}; maximum ${CSV_IMPORT_LIMITS.maxRows})`);
  }
  const rows = dataRows.map((cells, rowIndex) => {
    if (cells.length > headers.length) {
      throw new CsvParseError(`Row ${rowIndex + 2} has more columns than the header row`);
    }
    const record: Record<string, string> = {};
    headers.forEach((header, columnIndex) => {
      const value = cells[columnIndex] ?? "";
      if (value.length > CSV_IMPORT_LIMITS.maxCellLength) {
        throw new CsvParseError(`Row ${rowIndex + 2}, column "${header}" exceeds the maximum field length (${CSV_IMPORT_LIMITS.maxCellLength} characters)`);
      }
      record[header] = value;
    });
    return record;
  });

  return { headers, rows };
}

/** Spreadsheet formula-injection prefixes neutralised on export — Excel/Sheets/LibreOffice all treat a leading one of these as the start of a formula. */
const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];

/** Prefixes a cell with `'` if it would otherwise be interpreted as a spreadsheet formula by the opening application. */
export function neutralizeCsvFormula(value: string): string {
  return FORMULA_PREFIXES.some((prefix) => value.startsWith(prefix)) ? `'${value}` : value;
}

function escapeCsvCell(value: string): string {
  const neutralized = neutralizeCsvFormula(value);
  return /[",\r\n]/.test(neutralized) ? `"${neutralized.replace(/"/g, "\"\"")}"` : neutralized;
}

/** Serialises rows into RFC 4180 CSV text with a deterministic header order and CSV-injection neutralization applied to every cell. */
export function stringifyCsv(headers: readonly string[], rows: ReadonlyArray<Readonly<Record<string, string | number | boolean | null>>>): string {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(headers.map((header) => escapeCsvCell(row[header] === null || row[header] === undefined ? "" : String(row[header]))).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
