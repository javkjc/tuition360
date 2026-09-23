/**
 * @zeren/data-exchange — format resolution for the generic data-exchange
 * core.
 *
 * Kept separate from `core.ts` for two reasons:
 *
 * 1. `core.ts` is safe for a browser bundle (its own format descriptors and
 *    capability-resolution functions). Only this module pulls in the XLSX
 *    libraries, so they stay out of the browser bundle for a consumer that
 *    only needs `core.ts`.
 * 2. The XLSX and JSON adapters import the shared error type and descriptors
 *    from `core.ts`; resolving them here keeps that dependency one-way with
 *    no import cycle.
 *
 * Still entirely generic: `dataset` here is an opaque string used to look
 * capabilities up in a registry supplied by the caller, to name an exported
 * worksheet, and to stamp/verify the JSON envelope. No application entity is
 * imported, and no application dataset id is hard-coded — every function
 * below takes the `DataExchangeRegistry` as an explicit argument.
 */
import {
  CSV_FORMAT_ADAPTER,
  isDataExchangeFormatEnabled,
  type DataExchangeDirection,
  type DataExchangeFormatAdapter,
  type DataExchangeRegistry,
} from "./core.js";
import { createJsonFormatAdapter } from "./json-format.js";
import { createXlsxFormatAdapter } from "./xlsx.js";

/**
 * Returns the adapter for `formatId` if — and only if — the supplied
 * capability registry enables that format for this dataset and direction. A
 * `null` result is a 400 at the caller's route, which is what makes the
 * registry a real server-side check rather than a UI convenience.
 */
export function resolveFormatAdapter(
  registry: DataExchangeRegistry,
  dataset: string,
  direction: DataExchangeDirection,
  formatId: string,
): DataExchangeFormatAdapter | null {
  if (!isDataExchangeFormatEnabled(registry, dataset, direction, formatId)) return null;
  switch (formatId) {
    case "csv": return CSV_FORMAT_ADAPTER;
    case "xlsx": return createXlsxFormatAdapter(dataset);
    case "json": return createJsonFormatAdapter(dataset);
    default: return null;
  }
}

export type DataExchangeUpload =
  | { readonly adapter: DataExchangeFormatAdapter; readonly content: string | ArrayBuffer }
  | { readonly error: "invalid_import_request" | "unsupported_import_format" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Decodes standard base64 into bytes. `atob` is a global in both the Workers runtime and Node 22. */
function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

/**
 * Reads the `{ format, content }` upload envelope every import route accepts.
 * `content` is the file's text for a textual format and standard base64 of
 * the file's bytes for a binary one — a JSON request body cannot carry raw
 * binary, and base64 keeps one request shape across all formats instead of
 * forking the route into a multipart branch.
 *
 * The format is checked against the supplied capability registry here,
 * before any parsing, database read or write happens.
 */
export function readDataExchangeUpload(registry: DataExchangeRegistry, body: unknown, dataset: string): DataExchangeUpload {
  if (!isRecord(body)) return { error: "invalid_import_request" };
  const formatId = typeof body.format === "string" ? body.format : null;
  const content = typeof body.content === "string" ? body.content : null;
  if (formatId === null || content === null) return { error: "invalid_import_request" };
  const adapter = resolveFormatAdapter(registry, dataset, "import", formatId);
  if (!adapter) return { error: "unsupported_import_format" };
  if (!adapter.binary) return { adapter, content };
  try {
    return { adapter, content: base64ToArrayBuffer(content) };
  } catch {
    return { error: "invalid_import_request" };
  }
}

export function isDataExchangeUploadError(value: DataExchangeUpload): value is { readonly error: "invalid_import_request" | "unsupported_import_format" } {
  return "error" in value;
}
