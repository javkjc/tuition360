# @zeren/data-exchange (candidate — not a package yet)

Package-readiness metadata for the generic data-exchange core, in the same
shape as `packages/zeren-pagination/README.md` and
`packages/zeren-test-harness/README.md`. This module is **not** in
`packages/`: it is `app/lib/data-exchange/core.ts` and
`app/lib/data-exchange/formats.ts`, imported by relative path from both
worker route handlers and client components. This doc exists so its
package-readiness can be assessed the same way the two `packages/zeren-*`
modules already are, without physically relocating it — see "Why this isn't
in packages/ yet" below.

For the full layering write-up, security-boundary split, and design
rationale (why `read-excel-file`/`write-excel-file`, JSON prototype-pollution
defence, curriculum grouping semantics, etc.), see
`docs/implementation/DATA_EXCHANGE_BOUNDARY.md` — this doc is the concise
package-metadata summary, that one is the detailed record.

## Purpose

Give any application that accepts/produces tabular data (CSV, XLSX, JSON)
one place to get:

- a shared file-format adapter contract (`parse`/`serialize`) so a dataset's
  import/export logic is written once, against the contract, not once per
  format
- three real format implementations behind that contract: CSV
  (`app/lib/domain/csv.ts`), XLSX (`app/lib/domain/xlsx.ts`), JSON
  (`app/lib/domain/json-format.ts`)
- a capability registry (`DATA_EXCHANGE_REGISTRY`) that is the single
  server-side-enforced source of truth for which dataset accepts/produces
  which format in which direction
- bounded, redacted parse-error reporting (`DataExchangeParseError`,
  `boundedParseErrorMessage`) so a hostile or malformed file never leaks an
  unbounded internal error string to a client
- a row-count limit shared across every dataset/format (`parseImportFile`)

## Runtime

Cloudflare Workers (edge) and Node (tests) — no `node:fs`, no `Buffer`
assumption. `formats.ts` deliberately isolates the two binary-format
libraries (`read-excel-file`/`write-excel-file`) from `core.ts` so a client
(browser) bundle that only needs format descriptors and the capability
registry never pulls in the spreadsheet parsing code.

## Entry points

- `app/lib/data-exchange/core.ts` — format descriptors, the format-adapter
  contract, the CSV adapter, the capability registry, `parseImportFile`. Safe
  to import from a client bundle (browser or worker).
- `app/lib/data-exchange/formats.ts` — `resolveFormatAdapter`,
  `readDataExchangeUpload`. Server-side only (pulls in the XLSX/JSON
  libraries); the one place all three format adapters are resolved.

## Dependencies

`core.ts`: `app/lib/domain/csv.ts` only (dependency-free, hand-written RFC
4180 implementation). `formats.ts`: `read-excel-file`/`write-excel-file`
(XLSX) and `core.ts`'s own JSON adapter — see
`docs/implementation/DATA_EXCHANGE_BOUNDARY.md` for why those two npm
packages were selected over `xlsx`/`exceljs`.

## Peer dependencies

None. No framework assumption (no React, no Next.js import), no auth
package import, no database/repository type import.

## Non-goals

- **Not a dataset definition.** It has no concept of a Student, a
  Guardian, or a Curriculum. `app/lib/domain/student-import.ts` and
  `app/lib/domain/curriculum-import.ts` are dataset adapters that sit above
  this module, never inside it — enforced by
  `tests/data-exchange-boundary.test.mjs`.
- **Not an authorization layer.** It has no concept of a permission, a
  role, or who may import/export what — that is `worker/import-export-api.ts`
  / `worker/curriculum-import-api.ts` / `worker/export-api.ts`'s job, via
  `authorizeTuition360Request`.
- **Not a repository/storage layer.** Parsing produces `ParsedTable`
  (`{ headers, rows }`) in memory; resolving that into a database write is
  entirely the caller's responsibility.
- **Not an HTTP layer.** No `Request`/`Response` type appears in `core.ts`
  or `formats.ts`; `readDataExchangeUpload` takes an already-parsed request
  body (`unknown`), not a `Request`.

## Maturity

**Level 2** (per `docs/implementation/ZEREN_FOUNDATION.md`'s maturity
model): zero domain coupling, enforced by a real boundary test across four
files (`core.ts`, `formats.ts`, `xlsx.ts`, `json-format.ts`); two real
internal consumers (students, curriculum) across three formats each. Not
Level 3+: no second Zeren-family application has imported this module or
built against its `DataExchangeFormatAdapter` contract, and its own
detailed doc self-declares "INTERNAL MODULE ONLY" — this doc does not
second-guess that. Nothing in this session advances it past Level 3 per
this session's hard constraints even if the evidence supported more.

## Why this isn't in `packages/` yet

Physically moving `app/lib/data-exchange/*` into `packages/zeren-data-exchange/`
would touch every import site across `worker/*.ts` and every client
component that reads format descriptors (`ImportStudentsPanel.tsx`,
`ExportDataPanel.tsx`) — a large, mechanical but invasive diff with real
regression risk for a session whose brief is to hardened, not restructure.
`packages/zeren-pagination` and `packages/zeren-test-harness` earned their
`packages/` location in *earlier* sessions (Z3, Z5) specifically because
that extraction was itself the deliverable. Relocating Data Exchange the
same way is a reasonable next step once a second application is close
enough to need it — the boundary test already guarantees the code inside
`core.ts`/`formats.ts` is relocatable with no source change, only import
path changes at each of its current call sites.
