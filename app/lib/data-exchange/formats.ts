/**
 * Z7 — Tuition360's application-level binding of the generic
 * `@zeren/data-exchange` format-resolution module (packages/zeren-data-exchange)
 * to Tuition360's own dataset registry (./registry.ts).
 *
 * Kept separate from `core.ts` for the same reason the generic package
 * splits the two: `core.ts` is imported by client components (the import/
 * export panels) for its format descriptors and capability registry, and
 * only this module pulls in the XLSX libraries (via the generic package),
 * so they stay out of the browser bundle.
 */
import {
  resolveFormatAdapter as resolveGenericFormatAdapter,
  readDataExchangeUpload as readGenericUpload,
  isDataExchangeUploadError,
  type DataExchangeUpload,
} from "../../../packages/zeren-data-exchange/src/formats";
import type { DataExchangeDirection, DataExchangeFormatAdapter } from "../../../packages/zeren-data-exchange/src/core";
import { DATA_EXCHANGE_REGISTRY } from "./registry";

export type { DataExchangeUpload };
export { isDataExchangeUploadError };

/**
 * Returns the adapter for `formatId` if — and only if — Tuition360's
 * capability registry enables that format for this dataset and direction. A
 * `null` result is a 400 at the route, which is what makes the registry a
 * real server-side check rather than a UI convenience.
 */
export function resolveFormatAdapter(dataset: string, direction: DataExchangeDirection, formatId: string): DataExchangeFormatAdapter | null {
  return resolveGenericFormatAdapter(DATA_EXCHANGE_REGISTRY, dataset, direction, formatId);
}

/**
 * Reads the `{ format, content }` upload envelope every import route
 * accepts, checked against Tuition360's capability registry before any
 * parsing, database read or write happens.
 */
export function readDataExchangeUpload(body: unknown, dataset: string): DataExchangeUpload {
  return readGenericUpload(DATA_EXCHANGE_REGISTRY, body, dataset);
}
