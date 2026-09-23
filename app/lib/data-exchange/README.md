# Data Exchange — Tuition360 application binding

F7 (see `docs/implementation/ZEREN_FOUNDATION.md`) physically relocated the
generic tabular import/export core into `packages/zeren-data-exchange/` — a
real, independently packageable module with its own `package.json`, exactly
like `packages/zeren-pagination/` and `packages/zeren-test-harness/`. It also
removed the Tuition360 dataset identities (`students`, `curriculum`, …) that
previously lived inside the generic core.

This directory (`app/lib/data-exchange/`) is what remains on the Tuition360
side of that boundary: Tuition360's own dataset registry, and a thin
application-level binding that lets every existing call site keep its
familiar two/three-argument shape.

For the full layering write-up, security-boundary split, and design
rationale (why `read-excel-file`/`write-excel-file`, JSON prototype-pollution
defence, curriculum grouping semantics, etc.), see
`docs/implementation/DATA_EXCHANGE_BOUNDARY.md`.

## Entry points

- `registry.ts` — `DATA_EXCHANGE_REGISTRY`: Tuition360's own dataset/
  capability table (`students`, `curriculum`, `curriculumContent`,
  `enrolments`, `lessons`, `reviews`, `reports`). This is DATASET registry,
  application-owned — the generic package never sees these names except as
  an opaque string passed in at the call site.
- `core.ts` — re-exports the generic package's format descriptors, adapter
  contract, parse-error shape and `parseImportFile` unchanged, and wraps
  `isDataExchangeFormatEnabled`/`enabledDataExchangeFormats` bound to
  `DATA_EXCHANGE_REGISTRY`. Safe to import from a client bundle (browser or
  worker) — pulls in no spreadsheet library.
- `formats.ts` — wraps the generic package's `resolveFormatAdapter`/
  `readDataExchangeUpload` bound to `DATA_EXCHANGE_REGISTRY`. Server-side
  only (pulls in the XLSX/JSON adapters via the generic package).

## Where the generic implementation now lives

`packages/zeren-data-exchange/` — see its own README for the full generic
API (CSV/XLSX/JSON adapters, format descriptors, `DataExchangeRegistry`
type, registry-parameterised capability resolution). Nothing in that
package imports from this directory, from `app/`, or from `worker/` —
enforced by `packages/zeren-data-exchange/test/no-domain-import.test.mjs`
and by `tests/data-exchange-boundary.test.mjs`, which also directly checks
the generic package's source text for a literal Tuition360 dataset id (not
merely for an import).

## Non-goals

- **Not a dataset definition.** Neither this directory nor the generic
  package has any concept of a Student, a Guardian, or a Curriculum.
  `app/lib/domain/student-import.ts` and `app/lib/domain/curriculum-import.ts`
  are dataset adapters that sit above this module, never inside it.
- **Not an authorization layer.** No concept of a permission, a role, or who
  may import/export what — that is `worker/import-export-api.ts` /
  `worker/curriculum-import-api.ts` / `worker/export-api.ts`'s job, via
  `authorizeTuition360Request`.
- **Not a repository/storage layer.** Parsing produces `ParsedTable`
  (`{ headers, rows }`) in memory; resolving that into a database write is
  entirely the caller's responsibility.
- **Not an HTTP layer.** No `Request`/`Response` type appears anywhere in
  this boundary; `readDataExchangeUpload` takes an already-parsed request
  body (`unknown`), not a `Request`.

## Maturity

**Package-ready internal reusable boundary** (per
`docs/implementation/ZEREN_FOUNDATION.md`'s maturity model): the generic
core packs and installs in isolation from its real `packages/zeren-data-exchange/`
location, with no staged copy, and accepts a supplied fictional dataset
(`widgets`) using its real format adapters. Still awaiting a second real
application before any cross-application or Level 4 claim — see
`docs/implementation/ZEREN_FOUNDATION.md` for the exact wording this session
uses for that state.
