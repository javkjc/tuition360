# Data-exchange boundary (Z4/Z7, physically relocated by F7)

Written after proving the CSV import/export pipeline against a second,
materially different dataset (curriculum draft content) alongside the
original Student/Guardian consumer, then extended (Z7) to add two more file
formats — XLSX and JSON — at the same format-adapter boundary. Records the
layering so a future change doesn't accidentally blur it back together.

**F7 note**: every "GENERIC CORE" row below physically moved from
`app/lib/domain/*`/`app/lib/data-exchange/*` to `packages/zeren-data-exchange/src/*`
(same filenames, e.g. `app/lib/domain/csv.ts` → `packages/zeren-data-exchange/src/csv.ts`),
and the capability registry (dataset/direction → format) is no longer
inline in the core — it is supplied by the caller as a `DataExchangeRegistry`.
Tuition360's own registry is `app/lib/data-exchange/registry.ts`. The
layering rules below (what belongs in GENERIC CORE vs. DATASET DEFINITION)
are unchanged; only the generic core's physical location and its
registry-as-parameter shape changed. See the "Decision" section at the
bottom and `docs/implementation/ZEREN_FOUNDATION.md`'s F7/F8/F9 addendum
for the current evidence.

## Layers

| Piece | Layer | Where (as of F7) |
|---|---|---|
| RFC 4180 parse/serialize, size/row/column/cell limits, formula-injection neutralisation | GENERIC CORE | `packages/zeren-data-exchange/src/csv.ts` |
| XLSX (Office Open XML) parse/serialize, size/row/column/cell limits, string-typed-cell formula defence | GENERIC CORE | `packages/zeren-data-exchange/src/xlsx.ts` |
| JSON envelope parse/serialize, size/record/field limits, prototype-pollution defence | GENERIC CORE | `packages/zeren-data-exchange/src/json-format.ts` |
| Format adapter wrapper + row-count limit + summary counting | GENERIC CORE | `packages/zeren-data-exchange/src/core.ts` |
| Format descriptor table + registry-parameterised capability resolution (which dataset/direction may use which format, given a caller-supplied `DataExchangeRegistry`) | GENERIC CORE | `packages/zeren-data-exchange/src/core.ts` |
| Format resolution (`resolveFormatAdapter`) and the `{format, content}` upload envelope (base64 for binary formats) | GENERIC CORE | `packages/zeren-data-exchange/src/formats.ts` |
| Tuition360's own dataset/capability registry (`students`, `curriculum`, …) | APPLICATION CONFIGURATION | `app/lib/data-exchange/registry.ts` |
| Student/Guardian row shape, structural validation | DATASET DEFINITION | `app/lib/domain/student-import.ts` |
| Curriculum draft content row/group shape, structural validation | DATASET DEFINITION | `app/lib/domain/curriculum-import.ts` |
| Auth, D1 repository, revision/audit plumbing, synthetic-request execution against the real route handler, HTTP response envelope | TUITION360 ORCHESTRATION | `worker/import-export-api.ts`, `worker/curriculum-import-api.ts`, `worker/export-api.ts` |
| Import/export panels — format picker driven by the capability registry, base64 encoding for binary uploads | UI-SPECIFIC | `app/components/ImportStudentsPanel.tsx`, `app/components/ExportDataPanel.tsx` |

`app/lib/data-exchange/core.ts` has zero imports of any Tuition360 entity —
enforced by `tests/data-exchange-boundary.test.mjs`, mirroring
`packages/zeren-pagination/test/no-domain-import.test.mjs`. It does not know
"student" or "curriculum" exist. The same test file now also scans
`app/lib/data-exchange/formats.ts`, `app/lib/domain/xlsx.ts` and
`app/lib/domain/json-format.ts` the same way: each may import only the small,
named set of generic modules/libraries its own module doc comment declares
(never a Tuition360 entity, and never each other except through `core.ts`'s
shared types), so the boundary holds for every format, not only CSV.

`core.ts` itself deliberately imports only the CSV adapter (no format
implementation needs an npm dependency, so it stays safe to import from a
client bundle). The XLSX and JSON adapters — and the spreadsheet libraries
they pull in — are resolved one level up, through `formats.ts`, which is the
only module allowed to import `xlsx.ts` and `json-format.ts` directly. This
is why the import/export panels import from `core.ts` (format descriptors,
capability registry) rather than from `formats.ts`: it keeps `read-excel-file`
and `write-excel-file` server-side only.

## Why curriculum draft content, and what was deliberately left out

Curriculum was investigated per the Z4 brief rather than assumed suitable.
The existing domain commands (`EduTrackService.createCurriculum` /
`addLessonTemplate`) already support exactly the shape needed — create a
brand-new v1 draft and append lesson templates to it — with no schema
change and no bypass of domain rules. So curriculum import is scoped to
**draft creation only**:

- imported: curriculum identifier/name/description/target tier/related
  assessment definition, version metadata already supported by
  `createCurriculum`, and lesson template title/overview/objectives/planned
  activities via `addLessonTemplate`.
- never imported: published-version mutations, enrolments, student
  progress, completed sessions, or historical report data. Published
  `CurriculumVersion` immutability is untouched — import never writes to a
  published version, and every write goes through `handleCurriculumRequest`
  (the same handler `/api/curriculum/*` uses), never a direct repository
  write.

### Merge semantics: create-new-only, never merge

A `curriculum_code` that matches an existing `CurriculumDefinition` is
reported as a **duplicate** in preview and **skipped** in commit — its rows
are never applied. The importer does not attempt to add lessons to an
existing draft, amend a published version, or otherwise merge imported
content into existing state. This was a deliberate choice, not an oversight:
curriculum's draft/publish/amend/archive model already has careful guards
around what can enter a draft and when (publish-readiness validation, the
discard-draft path, amend/archive guards), and CSV row order/grouping gives
no reliable signal for "the operator meant this row to edit lesson template
X" versus "add a new lesson." Inventing that inference would risk silently
corrupting a draft an operator is editing by hand. Re-running the same
import twice is therefore idempotent by skipping, not by merging.

## Cardinality: why curriculum import is grouped, not row-per-entity

Student import is one CSV row = one entity. Curriculum content is
genuinely different: many rows (one per lesson) describe one curriculum,
grouped by `curriculum_code` — the first row for a code carries the
curriculum-level fields, later rows for the same code carry only lesson
fields. This grouping/ungrouping logic lives in
`app/lib/domain/curriculum-import.ts` (`groupCurriculumImportRows`), not in
the generic core, because it is not something a third, cardinality-different
dataset could reuse as-is — it is honestly dataset-specific.

## Capability registry and format adapters

`app/lib/data-exchange/core.ts` defines `DataExchangeFormatAdapter` — one
shared contract (`parse`/`serialize`, plus the descriptor fields every client
needs: id, label, extensions, MIME type, binary-ness) — and now three real
implementations sit behind it: `CSV_FORMAT_ADAPTER`, `createXlsxFormatAdapter`
and `createJsonFormatAdapter`. Dataset validation, preview, execution, and
result handling are written against the adapter interface, never against a
specific format, which is what let XLSX and JSON slot in at Z7 without
touching `worker/import-export-api.ts` or `worker/curriculum-import-api.ts`
beyond reading `format` out of the request body/query string.

`DATA_EXCHANGE_REGISTRY` (in `core.ts`) is the single source of truth for
which formats a dataset/direction accepts, checked server-side by
`resolveFormatAdapter`/`isDataExchangeFormatEnabled` before any parsing,
database read or write — a disabled combination is a 400, never a route that
merely isn't linked to in the UI. Current shape:

- `students`, `curriculum` (the two importable datasets): CSV, XLSX and JSON
  enabled in **both** directions. JSON import is enabled here rather than
  left off even though it is the least "natural" spreadsheet format, because
  the adapter has to exist and be hardened for export symmetry anyway (every
  dataset's export offers JSON as the machine-readable interchange format),
  and enabling import too is what makes format/dataset orthogonality
  testable end-to-end — the same records import identically whether they
  arrive as CSV, XLSX or JSON (see `tests/data-exchange-cross-format.test.mjs`).
- `curriculumContent`, `enrolments`, `lessons`, `reviews`, `reports`
  (export-only projections): CSV, XLSX and JSON enabled for **export only**
  (`import: []`). There is no domain command these could import into as a
  standalone row-per-entity dataset — `curriculumContent` in particular is a
  lesson-level projection of `curriculum`, which is the importable dataset
  for that data.

### Package selection: why `read-excel-file` / `write-excel-file`

Three options were weighed for the XLSX adapter, all rejected but one:

- **`xlsx` (SheetJS), rejected.** The npm-published build is stuck at
  `0.18.5` with an unpatched prototype-pollution advisory
  (GHSA-4r6h-8v6p-xvw6) and an unpatched ReDoS advisory (GHSA-5pgg-2g8v-p4x9).
  Fixes exist only on SheetJS's own CDN outside npm, which this codebase does
  not install packages from.
- **`exceljs`, rejected.** A heavy, Node-`fs`/stream-oriented dependency tree
  built around reading/writing real files on a real filesystem — incompatible
  with this app's Cloudflare Workers edge runtime, which has no `fs`.
- **`read-excel-file` + `write-excel-file`, selected.** Same maintainer, MIT
  licensed, actively maintained, zero install scripts anywhere in either
  dependency tree, `npm audit` reports 0 vulnerabilities for the final
  dependency set, and both ship an isomorphic `/universal` build with no
  `fs`/`Buffer`/`process` usage — the two adapters in `app/lib/domain/xlsx.ts`
  import exactly those `/universal` entry points, which is what makes them
  usable from a Cloudflare Workers request handler.

### JSON adapter: prototype-pollution defence

`JSON.parse` will happily produce an object with an *own* property literally
named `__proto__`, `constructor` or `prototype` — none of those keys go
through the language's normal prototype machinery when they arrive this way,
but a careless `accumulator[key] = value` write elsewhere in a codebase can
still be tricked into reaching a prototype through one of them.
`app/lib/domain/json-format.ts` treats this as fail-closed: any record
carrying one of those three exact key names is rejected outright (never
silently dropped, never merged) before a canonical row is built, and every
accepted key is installed onto a **fresh object literal** with
`Object.defineProperty`, never with `accumulator[key] = value`. See
`FORBIDDEN_RECORD_KEYS` and the tests in `tests/json-format.test.mjs`, which
assert not just that the hostile input is rejected but that `Object.prototype`
is genuinely unmodified afterwards.

## Decision

**Superseded by F7** (see `docs/implementation/ZEREN_FOUNDATION.md`). The
generic core physically moved to `packages/zeren-data-exchange/src/`
(real `package.json`, packs and installs in isolation from its real
location, no staged copy), and `DATA_EXCHANGE_REGISTRY` — which previously
hard-coded Tuition360's dataset ids inside the generic core — was removed
from it entirely: every capability-resolution function now takes a
`DataExchangeRegistry` as an explicit argument, and Tuition360's own
registry lives in `app/lib/data-exchange/registry.ts`. A fictional
`widgets` dataset uses the generic core identically to `students` or
`curriculum`, proven by `packages/zeren-data-exchange/test/widgets-conformance.test.mjs`,
which imports nothing from Tuition360.

Two real, materially different consumers still share the generic core
honestly (no `if (dataset === ...)` branching anywhere in
`packages/zeren-data-exchange/src/`), and three real file formats share
the same `DataExchangeFormatAdapter` contract with no `if (format === ...)`
branching outside `formats.ts`'s own resolution switch.

**PACKAGE-READY LEVEL 3.** This is still not "proven reusable" in the
cross-application sense the maturity model reserves for Level 4: no second
Zeren-family application has actually imported this module or built
against its contract yet — only a fictional in-repo dataset has. The
module stays a `packages/zeren-*` candidate for that proof in a later
session, once a second Zeren-family app exists.
