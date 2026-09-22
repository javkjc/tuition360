// Z7 test fixture builder — writes a minimal, valid `.xlsx` workbook (a
// stored/uncompressed zip of Office Open XML parts) from plain JS values.
//
// Hand-rolled on purpose rather than reusing `write-excel-file`: these
// fixtures need to express shapes a well-behaved writer will not produce —
// formula cells carrying a cached value, several worksheets where the first
// is not called "Sheet1", a blank first sheet, duplicate headers — so that
// the XLSX import path can be tested against hostile and pathological files,
// not only against files this codebase itself wrote.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

/** Builds a zip archive with every entry STORED (no compression). */
function buildZip(entries) {
  const encoder = new TextEncoder();
  const locals = [];
  const central = [];
  let offset = 0;

  for (const [path, text] of entries) {
    const nameBytes = encoder.encode(path);
    const dataBytes = encoder.encode(text);
    const crc = crc32(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true); // version needed
    localView.setUint16(6, 0, true); // flags
    localView.setUint16(8, 0, true); // method: stored
    localView.setUint16(10, 0, true); // time
    localView.setUint16(12, 0x21, true); // date (1980-01-01)
    localView.setUint32(14, crc, true);
    localView.setUint32(18, dataBytes.length, true);
    localView.setUint32(22, dataBytes.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    locals.push(local);

    const header = new Uint8Array(46 + nameBytes.length);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x02014b50, true);
    headerView.setUint16(4, 20, true);
    headerView.setUint16(6, 20, true);
    headerView.setUint16(8, 0, true);
    headerView.setUint16(10, 0, true);
    headerView.setUint16(12, 0, true);
    headerView.setUint16(14, 0x21, true);
    headerView.setUint32(16, crc, true);
    headerView.setUint32(20, dataBytes.length, true);
    headerView.setUint32(24, dataBytes.length, true);
    headerView.setUint16(28, nameBytes.length, true);
    headerView.setUint32(42, offset, true);
    header.set(nameBytes, 46);
    central.push(header);

    offset += local.length;
  }

  const centralSize = central.reduce((total, part) => total + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  const total = offset + centralSize + end.length;
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...locals, ...central, end]) {
    output.set(part, cursor);
    cursor += part.length;
  }
  return output.buffer;
}

function escapeXml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function columnName(index) {
  let name = "";
  let remaining = index;
  do {
    name = String.fromCharCode(65 + (remaining % 26)) + name;
    remaining = Math.floor(remaining / 26) - 1;
  } while (remaining >= 0);
  return name;
}

/**
 * Renders one cell. A cell may be:
 *  - `null`/`undefined` — omitted entirely (a genuinely empty cell)
 *  - a string — an inline string cell
 *  - `{ number }` — a numeric cell
 *  - `{ boolean }` — a boolean cell
 *  - `{ formula, cached }` — a formula cell carrying its last computed value
 *  - `{ rawType, rawValue }` — an escape hatch for unusual cell types
 */
function renderCell(reference, cell) {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "string") {
    return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
  }
  if (typeof cell === "number") return `<c r="${reference}"><v>${cell}</v></c>`;
  if (typeof cell === "boolean") return `<c r="${reference}" t="b"><v>${cell ? 1 : 0}</v></c>`;
  if (typeof cell === "object" && "formula" in cell) {
    const cached = cell.cached === undefined ? "" : `<v>${escapeXml(cell.cached)}</v>`;
    return `<c r="${reference}" t="str"><f>${escapeXml(cell.formula)}</f>${cached}</c>`;
  }
  if (typeof cell === "object" && "rawValue" in cell) {
    const type = cell.rawType ? ` t="${cell.rawType}"` : "";
    return `<c r="${reference}"${type}><v>${escapeXml(cell.rawValue)}</v></c>`;
  }
  throw new Error(`unsupported fixture cell: ${JSON.stringify(cell)}`);
}

function renderSheet(rows) {
  const body = rows
    .map((cells, rowIndex) => {
      const rendered = cells.map((cell, columnIndex) => renderCell(`${columnName(columnIndex)}${rowIndex + 1}`, cell)).join("");
      return `<row r="${rowIndex + 1}">${rendered}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

/**
 * Builds an `.xlsx` ArrayBuffer.
 * @param sheets Array of `{ name, rows }`. The FIRST entry becomes the first
 *   worksheet — the only one the importer is allowed to read.
 */
export function buildXlsxFixture(sheets) {
  const relationships = sheets
    .map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`)
    .join("");
  const sheetTags = sheets
    .map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"${sheet.hidden ? ' state="hidden"' : ""}/>`)
    .join("");

  const entries = [
    ["[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
      + `<Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
      + sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")
      + `</Types>`],
    ["_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + `<Relationship Id="rIdWorkbook" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" `
      + `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetTags}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`],
    ...sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, renderSheet(sheet.rows)]),
  ];

  return buildZip(entries);
}

/** Convenience: a single-worksheet workbook from a header row plus data rows. */
export function buildXlsxTable(headers, rows, { name = "Sheet1" } = {}) {
  return buildXlsxFixture([{ name, rows: [headers, ...rows] }]);
}

export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
