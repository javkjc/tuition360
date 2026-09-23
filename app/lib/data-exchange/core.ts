/**
 * Z4/Z7 — Tuition360's application-level binding of the generic
 * `@zeren/data-exchange` core (packages/zeren-data-exchange) to Tuition360's
 * own dataset registry (./registry.ts).
 *
 * This module re-exports the generic, dataset-agnostic pieces (the
 * file-format adapter contract, the format descriptor table, parse-error
 * shape, and `parseImportFile`) unchanged, and wraps the two
 * registry-parameterised capability functions so every existing call site
 * keeps its familiar two/three-argument shape without needing to pass
 * `DATA_EXCHANGE_REGISTRY` explicitly at every call.
 *
 * It must never import or reference a Tuition360 domain concept (Student,
 * Guardian, Curriculum, Lesson, Enrolment, Review, Report) — those live in
 * dataset adapters (e.g. app/lib/domain/student-import.ts,
 * app/lib/domain/curriculum-import.ts) and in the worker handlers that wire
 * a dataset adapter to a repository and an HTTP route. See
 * docs/implementation/DATA_EXCHANGE_BOUNDARY.md for the full layering
 * write-up.
 *
 * It also deliberately imports no format implementation other than the
 * generic core's descriptors: the XLSX and JSON adapters are resolved
 * through `app/lib/data-exchange/formats.ts` so that client bundles (the
 * import and export panels) can read format metadata and the capability
 * registry from here without pulling the spreadsheet libraries into the
 * browser.
 */
export {
  DataExchangeParseError,
  MAX_PARSE_ERROR_MESSAGE_LENGTH,
  boundedParseErrorMessage,
  DATA_EXCHANGE_FORMATS,
  requireTextInput,
  requireBinaryInput,
  CSV_FORMAT_ADAPTER,
  parseImportFile,
  isImportFileParseError,
  countByStatus,
  type DataExchangeFormatDescriptor,
  type ParsedTable,
  type DataExchangeExportRow,
  type DataExchangeFormatAdapter,
  type ParsedImportFile,
  type ImportFileParseError,
  type DataExchangeDirection,
} from "../../../packages/zeren-data-exchange/src/core";

import {
  enabledDataExchangeFormats as resolveEnabledFormats,
  isDataExchangeFormatEnabled as resolveFormatEnabled,
  type DataExchangeDirection,
  type DataExchangeFormatDescriptor,
} from "../../../packages/zeren-data-exchange/src/core";
import { DATA_EXCHANGE_REGISTRY } from "./registry";

export { DATA_EXCHANGE_REGISTRY } from "./registry";

/** Whether `dataset` accepts/produces `formatId` in `direction`, per Tuition360's own registry. The single authority for both the UI and the route guards. */
export function isDataExchangeFormatEnabled(dataset: string, direction: DataExchangeDirection, formatId: string): boolean {
  return resolveFormatEnabled(DATA_EXCHANGE_REGISTRY, dataset, direction, formatId);
}

/** The format descriptors enabled for a dataset/direction — what the UI renders its picker from. */
export function enabledDataExchangeFormats(dataset: string, direction: DataExchangeDirection): readonly DataExchangeFormatDescriptor[] {
  return resolveEnabledFormats(DATA_EXCHANGE_REGISTRY, dataset, direction);
}
