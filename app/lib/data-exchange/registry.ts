/**
 * Z7 — Tuition360's own DATASET REGISTRY (application-owned).
 *
 * The generic `@zeren/data-exchange` core (packages/zeren-data-exchange)
 * holds no application dataset identity of any kind — every capability
 * function it exports takes a `DataExchangeRegistry` as an explicit
 * argument. This file is that argument: the one place Tuition360 declares
 * which dataset supports which operation/format. See
 * docs/implementation/DATA_EXCHANGE_BOUNDARY.md for the full layering
 * write-up.
 *
 * Keys are the dataset/resource ids already used in the URLs
 * (`/api/import/:dataset/...`, `/api/export/:resource`). `students` and
 * `curriculum` are the two importable datasets; every other key is an
 * export-only projection and therefore carries an empty `import` list.
 *
 * JSON import is enabled for the two importable datasets rather than left
 * off: the adapter has to exist and be hardened for export symmetry anyway,
 * and enabling it is what makes format/dataset orthogonality testable
 * end-to-end (the same records import identically as CSV, XLSX or JSON).
 * JSON export is enabled everywhere as the machine-readable interchange
 * format.
 */
import type { DataExchangeRegistry } from "../../../packages/zeren-data-exchange/src/core";

const ALL_EXPORT_FORMATS = ["csv", "xlsx", "json"] as const;
const ALL_IMPORT_FORMATS = ["csv", "xlsx", "json"] as const;

export const DATA_EXCHANGE_REGISTRY: DataExchangeRegistry = {
  students: { import: ALL_IMPORT_FORMATS, export: ALL_EXPORT_FORMATS },
  /** The grouped lesson-content dataset behind `/api/import/curriculum/*`. */
  curriculum: { import: ALL_IMPORT_FORMATS, export: ALL_EXPORT_FORMATS },
  /** Export-only projection of the same curriculum content in import column order. */
  curriculumContent: { import: [], export: ALL_EXPORT_FORMATS },
  enrolments: { import: [], export: ALL_EXPORT_FORMATS },
  lessons: { import: [], export: ALL_EXPORT_FORMATS },
  reviews: { import: [], export: ALL_EXPORT_FORMATS },
  reports: { import: [], export: ALL_EXPORT_FORMATS },
};
