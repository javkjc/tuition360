# Zeren Foundation

This is the first map of "Zeren Foundation" — the set of modules inside the
Tuition360 codebase written generically enough that they could, in
principle, outlive or be shared beyond this single application. It exists
because Z3–Z9 progressively pulled several of them into their own
directories (`packages/zeren-*`) or their own files, and no single place
previously said what exists, how mature each piece actually is, or what the
rule is for a module moving from "code that happens to be generic" to "a
capability another application could safely depend on."

## What Zeren Foundation is — and is not

**It is**: an honest inventory of the modules in this repository that are
written without Tuition360-entity coupling (no `Student`, `Guardian`,
`Curriculum`, `Enrolment`, `Lesson`, `Review`, or `Report` concept inside
them), plus a maturity model for talking about how proven that separation
is, plus the automated tests that actually enforce it.

**It is not**:
- **Not a framework.** There is no plugin system, no shared runtime, no
  cross-cutting configuration layer. Each module is a small, independent
  piece of code with its own explicit API.
- **Not a package registry yet.** Nothing here is published anywhere.
  `@zeren/pagination` and `@zeren/test-harness` are directories inside this
  repository (`packages/zeren-pagination`, `packages/zeren-test-harness`),
  imported by relative path — not installable packages. The one module that
  *is* packaged as an installable artifact, `@zeren/reusable-auth` (a
  vendored `.tgz`), predates this session's work, is off-limits to modify
  here, and this repository has no visibility into whether anything outside
  it consumes that package.
- **Not proof of reuse.** Every module below is currently used by exactly
  one application: Tuition360. "Looks generic" and "is proven reusable" are
  different claims, and this document is careful to keep them separate —
  see the maturity model.

## The maturity model

| Level | Meaning |
|---|---|
| **0** | Application code. Tuition360-entity-coupled; not a candidate. |
| **1** | Cohesive internal module. Has a clear boundary and its own file(s), but is small, single-consumer, or not yet tested for domain isolation. |
| **2** | Multiple real consumers inside one application. The module has proven useful more than once inside Tuition360, but nothing outside this app has ever imported it. |
| **3** | Clean reusable boundary, ready for second-app proof. Zero domain coupling, an explicit/parameterized API, and — critically — a real automated test that would fail the build if domain coupling were reintroduced. Still single-application in practice. |
| **4** | Proven in multiple applications. A second real consumer exists and this repository can see it. |
| **5** | External Zeren package. Published, versioned, installed as a dependency rather than imported by relative path. |

A module is judged on evidence in *this* repository. A generic-looking API
is not, by itself, grounds to advance a level — Level 3 specifically
requires a real enforced test, not a claim in a doc, and Level 4/5 require
a second consumer this repo can actually see.

## Dependency-direction rule

A generic module never imports Tuition360 domain code. Tuition360's own
adapter/domain layer imports the generic module — never the reverse. In
this codebase that looks like:

```
Tuition360 domain/adapter code (worker/*.ts, app/lib/domain/*.ts, scripts/perf/harness.mjs, tests/support/*.mjs)
        │  imports
        ▼
Generic Zeren module (packages/zeren-pagination, packages/zeren-test-harness, packages/zeren-data-exchange, packages/zeren-request-context)
```

Every module at Level 2+ below has (or, for Request Context, now has as of
this session) a real static-import-scan test enforcing this in one
direction: the generic module's own source is scanned for import
specifiers, and none may reference a Tuition360-entity-specific path. These
tests fail the build on a violation — they are not documentation.

## Module inventory and maturity classification

| Module | Level | One-line reason |
|---|---|---|
| Reusable Auth | 2 | Already packaged as an installable `.tgz` and consumed across 16 `worker/*.ts` + 3 `app/*.tsx` files + 4 scripts inside Tuition360 — real multi-site internal reuse — but this repo has no visibility into any consumer outside itself, so Level 4/5 cannot be claimed from here. |
| Pagination | 3 | Zero domain coupling (real, enforced `no-domain-import.test.mjs`), a small explicit API (`parsePagination`, `projectPage`, opaque cursor codec), generic-looking defaults (`DEFAULT_PAGE_SIZE = 25`, `MAX_PAGE_SIZE = 100` — round numbers, no Tuition360-specific figure baked in), and five real internal consumers (`worker/*-list-api.ts`) through one entry point (`worker/pagination.ts`) — structurally ready for a second app, not yet proven in one. |
| Data Exchange | 3 | **F7 (this session)**: physically relocated to `packages/zeren-data-exchange/` (real `package.json`, real `npm pack` from its real location, real isolated install/typecheck/conformance — no staged copy) and `DATA_EXCHANGE_REGISTRY` (the hard-coded Tuition360 dataset ids) removed from the generic core — every capability function now takes a `DataExchangeRegistry` as an explicit argument, proven with a fictional `widgets` dataset (`packages/zeren-data-exchange/test/widgets-conformance.test.mjs`) that imports nothing from Tuition360. Boundary enforced by both an import-graph scan and a literal-string grep for Tuition360 dataset ids (`tests/data-exchange-boundary.test.mjs`). |
| Test Harness | 3 | The cleanest module in the inventory: zero domain coupling *and* zero `@zeren/reusable-auth` coupling, both enforced by real tests (`no-domain-import.test.mjs`, `no-reusable-auth-import.test.mjs`), migration files/dir passed as explicit constructor params (no hardcoded Tuition360 migration names), SQLite-only and says so. One direct consumer file plus an adapter (`scripts/perf/harness.mjs`) reused by ~10 more, plus five test files migrated onto it directly in this session. |
| Request Context | 3 | **F8 (this session)**: split into a generic core (`packages/zeren-request-context/`, **zero** dependency of any kind, enforced by `no-domain-import.test.mjs`) and a thin Tuition360 integration layer (`worker/request-context.ts`) that injects `createRequestId` from `@zeren/reusable-auth/logging` as a `RequestIdFactory` rather than importing it inside the generic core — chosen over fixing the broken `file:` dependency declaration because the dependency existed for one non-auth-specific helper. Real fixed security vulnerability behind it (guardian bearer-token path-leak into logs) still regression-tested. Packs and installs in isolation with zero runtime dependencies. |
| Share Links | 1 | A cohesive single file (`worker/share-api.ts`, 268 lines) but tightly coupled to `reportVersionId` throughout — no generic "shareable resource" abstraction exists. Deferred, not a current candidate. |
| Demo Runtime | 1 | Small (`app/lib/runtime/mode.ts`, 26 lines), cohesive, but named and typed around the product (`Tuition360Mode`, `TUITION360_MODES`) rather than written generically. Single app. |
| Validation | 0 | Fully scattered per-domain (`student-validation.ts`, `guardian-validation.ts`, `take-home-validation.ts`, `lesson-validation.ts`, `curriculum-validation.ts`, `worker/domain-validation.ts`) — no shared/generic validation module exists to classify above application code. |
| UI Primitives | 1 | `app/components/ui.tsx` (118 lines) has genuinely domain-agnostic exports (`Button`, `Panel`, `Pagination`, etc.) but sits as a flat file with no folder separation from 23 domain-specific view components, no boundary test, single app. |
| Document Rendering | — (not a capability) | No PDF/DOCX generation exists in this codebase at all. What exists is plain HTML/SSR rendering and two deliberately-separate React render trees (staff vs. guardian) kept apart for security reasons, not for lack of genericity. There is nothing here to level-classify — it is not "deferred," it simply hasn't been built. |

### Reaffirmed non-extraction candidates (Level 0, Tuition360 domain)

- **Curriculum** — keys off `tuition360_curriculum_definitions`/`_versions` and `CurriculumVersion`/`LessonTemplate` shapes throughout; no cross-domain reuse evidence.
- **Screening** — keys off `tuition360_assessment_sessions`/`AssessmentSession`/rubric-scoring specific to Tuition360's intake process; no cross-domain reuse evidence.
- **Enrolment** — keys off `tuition360_enrolments`, student/teacher/curriculum-version identity, and the specific enrolment status machine; no cross-domain reuse evidence.
- **Lesson Delivery** — keys off `tuition360_lesson_sessions`, lesson templates, and the specific upcoming/current/completed status machine; no cross-domain reuse evidence.
- **Progress** — `app/data/progress.ts` computes Tuition360-specific progress rollups over enrolments/lessons/reviews; no cross-domain reuse evidence.
- **Reviews** — keys off `tuition360_reviews`, mid/final review kinds, and score/recommendation shapes specific to this domain; no cross-domain reuse evidence.

No Z7/Z8 work produced new evidence changing any of these six. Share Links
remains deferred (`reportVersionId` coupling confirmed unchanged this
session — see `worker/share-api.ts`). Document Rendering remains not-yet-a-
feature, confirmed by grep across this session's work; it was never
"investigated and found not generic enough," because nothing exists yet to
investigate.

## Security boundaries summary (9.5): owns / application owns

**Data Exchange** owns: structural file safety (size/row bounds), format
parsing (CSV/XLSX/JSON), formula-neutral export, bounded/redacted parse
errors (`DataExchangeParseError`). **Application owns**: authorization,
business validation (e.g. `student-validation.ts`), duplicate business
semantics, domain mutation, and resolving parsed rows into actual
`Student`/`Curriculum` writes.

**Request Context** owns: correlation id derivation/propagation
(`requestIdFor`, `mintRequestId`), safe request metadata (`routeClassOf`
collapses path-embedded ids/tokens before anything is logged), structured
request-completion/slow-request log lines. **Application owns**: domain
audit event definitions (`audit_events` rows, `PARENT_DECISION_RECORDED`,
etc.), what counts as a "slow" business operation beyond the generic HTTP
threshold, and deciding which fields are safe to put in `metadata`.

**Test Harness** owns: temporary migrated-SQLite creation, a D1-shaped
adapter over it, query counting, foreign-key integrity assertions, and
test-identity JWT/JWKS plumbing. **Application owns**: which migration
files to apply and in what order, what a permission string or role looks
like, all domain fixtures (a student, a completed screening, a golden-
journey enrolment), and every business-rule assertion made against the
harness-provisioned database.

**Pagination** owns: cursor encode/decode/validation
(`encodeCursor`/`decodeCursor`/`InvalidCursorError`), page-size clamping
(`DEFAULT_PAGE_SIZE`/`MAX_PAGE_SIZE`), and id-to-row projection
(`projectPage`). **Application owns**: what gets paginated, sort/filter
semantics, and authorization over which rows are visible before pagination
ever runs.

## Module error contracts (9.6)

No universal error hierarchy exists, and none is proposed here — this is
strictly a record of what already exists:

- **Pagination**: `InvalidCursorError extends Error` — its own small local
  error type, thrown on a malformed/tampered cursor. No Tuition360 error
  type imported.
- **Test Harness**: no custom error class. `assertNoForeignKeyViolations`
  throws Node's own `assert.AssertionError` via `node:assert/strict`. No
  Tuition360 error type imported (enforced by `no-domain-import.test.mjs`).
- **Data Exchange**: `DataExchangeParseError extends Error` (Z7) — its own
  small local error type for bounded, redacted parse failures. No
  Tuition360 error type imported (enforced by `data-exchange-boundary.test.mjs`).
- **Request Context**: defines no error type of its own; it only builds
  context values and logs. No Tuition360 error type imported (enforced by
  `request-context-boundary.test.mjs`, added in Z9).

## Module configuration (9.7)

- **Pagination**: takes `url` (a `URL`/string) into `parsePagination`, with
  `DEFAULT_PAGE_SIZE`/`MAX_PAGE_SIZE` as named exported constants a caller
  can read or (structurally) override — no hidden env read, no mutable
  global. The default values (25/100) are ordinary round numbers, not a
  Tuition360-specific figure (e.g. not "30" for a typical class size)
  smuggled in as if generic.
- **Test Harness**: `createTestDatabase({ migrationsDir, migrationFiles,
  location, bootstrapSql })` — every application-specific detail is an
  explicit parameter, confirmed unchanged after this session's edits. No
  env reads, no globals.
- **Data Exchange**: the format registry (`app/lib/data-exchange/formats.ts`)
  is an explicit, closed list a caller resolves through — no hidden
  environment-driven format selection.
- **Request Context**: `STATIC_ROUTE_SEGMENT` (the "is this a real static
  route word" regex) and `SLOW_REQUEST_THRESHOLD_MS` are module-level
  constants, not parameters — this is a real, if minor, instance of an
  app-tunable value that isn't exposed as config. Flagged here, not changed
  (out of scope for Z9; a future extraction would need to make these
  constructor params rather than constants).

## Versioning / compatibility strategy (9.8)

No package-release tooling exists or is proposed. Lightweight guidance
only:

- **Public contract stability**: a module's exported function/type names
  and parameter shapes are its contract. Once a second real consumer
  exists (Level 4), removing or renaming an export is a breaking change;
  today (Level ≤3, single consumer), internal call sites can move together
  with the module in one commit.
- **Additive vs. breaking**: adding a new named export, a new optional
  parameter with a safe default, or a new format adapter (Data Exchange) is
  additive. Changing an existing parameter's meaning, removing an export,
  or changing a thrown error's `name`/shape is breaking.
- **Adapter compatibility**: Tuition360's own adapters
  (`scripts/perf/harness.mjs` for Test Harness, `worker/pagination.ts` for
  Pagination, `tests/support/actors.mjs` for the new test-support layer)
  are the seam that should absorb a generic module's internal changes —
  callers should depend on the adapter, not reach past it into the
  generic module's internals (see 9.4 below).
- **Format-adapter versioning (Data Exchange)**: the `DataExchangeFormatAdapter`
  contract (`app/lib/data-exchange/formats.ts`) is what a 4th format (a
  hypothetical future adapter) must satisfy. Adding a format is additive as
  long as the existing CSV/XLSX/JSON adapters and `core.ts`'s exported
  shape are untouched; changing what an adapter must implement is breaking
  for all three existing adapters at once, so it should be treated with the
  same care as changing `core.ts` itself.

## Public API discipline (9.4)

Checked by grepping actual import specifiers across `worker/` and `app/`
against each Level-2+ module:

- **Pagination**: one file, `worker/pagination.ts`, re-exports
  `packages/zeren-pagination/src/index` (a relative deep path — there is no
  `@zeren/pagination` npm-resolvable alias in this repo, so this *is* the
  intended entry point). Every other consumer
  (`worker/work-queue-api.ts`, `worker/reports-list-api.ts`,
  `worker/reviews-list-api.ts`, `worker/lessons-list-api.ts`,
  `worker/students-list-api.ts`) imports `worker/pagination.ts`, never the
  package's `src/` directly. No deep-import violations found.
- **Data Exchange**: client-facing components
  (`app/components/ImportStudentsPanel.tsx`, `ExportDataPanel.tsx`) import
  `app/lib/data-exchange/core.ts`'s public descriptors, not an internal
  format adapter directly. `formats.ts` is the one place resolving
  XLSX/JSON — enforced by `data-exchange-boundary.test.mjs` itself. No
  deep-import violations found.
- **Test Harness**: every consumer (`scripts/perf/harness.mjs` and, after
  this session, `tests/t6-api.test.mjs`, `tests/t7-api.test.mjs`,
  `tests/t11-golden-journey.test.mjs`, `tests/access-scope.test.mjs`,
  `tests/t6-migration-provenance.test.mjs`, `tests/support/actors.mjs`)
  imports individual `packages/zeren-test-harness/src/*.mjs` files
  directly rather than the package's own `src/index.mjs` barrel. This
  matches the precedent `scripts/perf/harness.mjs` already set before this
  session (it was never changed to route through `index.mjs` either), so
  this document reports it as the established convention here rather than
  a violation to mechanically fix — fixing it would mean inventing a new
  integration style for this session's five migrated files while leaving
  the pre-existing adapter inconsistent, which the Z8 brief specifically
  said not to do. A future cleanup could route every consumer through
  `index.mjs` in one pass across all of them, including
  `scripts/perf/harness.mjs`, but that is out of scope here.

No fixes were needed in this session as a result — no file imported past an
intended entry point.

## Second-application proof plan (9.9)

Pagination, Test Harness, Data Exchange and Request Context are all
classified Level 3 as of F7/F8/F9 (this session) — package-ready internal
reusable boundaries, all four packed and installed in isolation from their
real repository locations. None has a second real consuming application, so
none may be classified Level 4. Proof plans for all four:

- **Pagination**: build a second application's entity list (any resource
  with an ordered, filterable collection) using the same
  `parsePagination(url)` / `projectPage(...)` contract and the same cursor
  codec, with that application's own sort/filter semantics layered on top.
  Success is that no change to `packages/zeren-pagination/src` is needed —
  only a new adapter file analogous to `worker/pagination.ts`.
- **Test Harness**: stand up another application's HTTP→SQLite integration
  suite using `createTestDatabase`/`sqliteD1Adapter`/
  `createAuthenticatedRequestFactory` against that application's own
  migration files and identity-token shape, mirroring what
  `scripts/perf/harness.mjs` already does for Tuition360. Success is zero
  changes to `packages/zeren-test-harness/src`.
- **Data Exchange**: use the same `DataExchangeFormatAdapter` contract and
  `DataExchangeRegistry` (supplied by the second application, exactly as
  Tuition360 supplies its own via `app/lib/data-exchange/registry.ts`) for
  a second application's CSV/XLSX/JSON import of an unrelated dataset.
  Success is adding a new consuming application with its own registry
  without touching `packages/zeren-data-exchange/src`.
- **Request Context**: wire a second application's own `RequestIdFactory`
  (its own id generator, or none at all — `crypto.randomUUID` directly)
  into `requestIdFor`/`buildRequestContext`, mirroring what
  `worker/request-context.ts` does for Tuition360 with
  `@zeren/reusable-auth/logging`. Success is that the second application
  never needs `@zeren/reusable-auth` to use this module — confirmed
  already by F9's isolated install (zero runtime dependencies).

Share Links and Document Rendering are not proof-plan candidates: Share
Links is schema-coupled and undecomposed; Document Rendering does not
exist.

## Package-readiness session addendum (F1–F3, this session)

- **Package metadata docs added**: `app/lib/data-exchange/README.md` and
  `worker/REQUEST_CONTEXT_README.md`, in the same purpose/runtime/entry
  points/deps/peer deps/non-goals/maturity shape as
  `packages/zeren-pagination/README.md` and
  `packages/zeren-test-harness/README.md`. Both new docs explain, and stand
  by, why the underlying code was **not** physically moved into
  `packages/zeren-*` this session — that would be a large, mechanical but
  import-path-touching diff outside a hardening-only session's scope, and
  neither module's classification changes as a result of adding the doc.
- **Export-resource metadata consolidated**: `worker/export-api.ts`'s
  `EXPORTS` table and `app/components/ExportDataPanel.tsx`'s own,
  independently hand-maintained `EXPORTS` array duplicated the same
  resource/permission list (and had already silently drifted — the panel's
  list omitted `curriculumContent` with no note saying that was
  deliberate). Both now read from one registry,
  `app/lib/domain/export-registry.ts` (`EXPORT_RESOURCE_METADATA`,
  `EXPORT_RESOURCE_ORDER`, `exportResourcesForPanel`). This lives in
  `app/lib/domain/`, not `app/lib/data-exchange/`, because it names
  Tuition360 resources by design — exactly what the generic data-exchange
  core documents itself as never containing.
- **Security re-audit (credential-in-log-line pattern) re-checked against
  newer surfaces**: the Z6 finding was a guardian bearer token logged via
  the raw request pathname (`worker/parent-report.ts`'s
  `/api/parent/report/<token>` route), fixed by `routeClassOf`. This
  session re-checked the same pattern — a secret or opaque identifier
  reaching a log line, error message, or audit trail — against the
  XLSX/JSON data-exchange adapters and the import/export/curriculum-import
  routes, which did not exist or were not in scope at Z6. Findings:
  - The upload envelope (`readDataExchangeUpload`,
    `app/lib/data-exchange/formats.ts`) is `{ format, content }` only — a
    client-supplied filename is never read into it, so there is no
    "uploaded filename logged" vector to close in this codebase's current
    upload design (files are never sent with their original name; the
    browser only sends format + base64/text content).
  - Every catch block in `worker/import-export-api.ts`,
    `worker/curriculum-import-api.ts`, and `worker/export-api.ts` logs only
    `errorName(error)` and `payloadIntegrityLogFields(error)` (resource
    type + internal record id) server-side — never `error.message`,
    `error.stack`, or a stringified raw error, which is what could in
    principle carry hostile upload content into a log line.
  - `worker/share-api.ts`/`worker/repositories/d1-edutrack-repository.ts`
    hash every report-share token before storage and never log a raw
    token; `ReportShare.token` is explicitly excluded from every export
    (`worker/export-api.ts`'s own doc comment, confirmed unchanged).
  - **No new leak found.** This is now enforced, not just asserted:
    `tests/log-leakage-audit.test.mjs` (new this session) asserts the
    upload envelope's shape and statically checks every logger call site
    in the three files above for `error.message`/`error.stack`/
    `String(error)`, so a future change reintroducing raw error content
    into a log field fails the build immediately, the same way
    `tests/request-context.test.mjs` already does for the original
    path-leak bug.

None of the above advances any module's Level classification beyond what
the existing table says — this addendum is corroborating evidence and
closed gaps, not new maturity.

## How a capability graduates

1. It is written with zero Tuition360-entity imports (Level 1).
2. It gains a second real internal consumer (Level 2).
3. A real automated test enforces the import boundary in this repository —
   not a comment, not this document — and the module's config is fully
   parameterized rather than env-/global-driven (Level 3).
4. A second application actually imports it, and this repository can see
   that dependency (Level 4).
5. It is published and installed as a versioned package rather than
   imported by relative path (Level 5).

Nothing in this repository skips a step by looking generic; each step
above requires evidence this document points at directly.

## Package-readiness session addendum (F4–F6)

**Ceiling reaffirmed: no module in this repository is above Level 3 as a
result of this session.** F4 packed and isolation-installed each module
outside this source tree; F5 assessed distribution readiness; F6 wrote an
extraction runbook for a future, not-yet-existing second application.
Packing a module, installing it in isolation, and passing a neutral
conformance suite against the installed artifact are none of them proof of
reuse — they prove the *boundary* is real, not that a second application
has ever exercised it. That remains true even where every check below
passed cleanly.

### F4 — packing rehearsal summary

Full command transcripts (npm pack contents, isolated-install directory
listings, symlink/path checks, isolated `tsc`, and conformance runs) live
in this session's record, not in this file; this is the durable finding
summary.

- **Pagination** (`packages/zeren-pagination`): packed and isolation-
  installed cleanly as-is, once `package.json` gained a `files` field, a
  real `dist` build (`tsconfig.json`, new this session), and `exports`.
  Zero runtime dependencies — isolated install added exactly one package.
- **Test Harness** (`packages/zeren-test-harness`): packed and isolation-
  installed cleanly once `package.json` declared `jose` as a real
  dependency. Before this fix, `src/identity.mjs`'s `import ... from
  "jose"` had no corresponding `dependencies` entry — undeclared-dependency
  risk exactly as F4.9 describes, not yet manifesting as hoisting-masked
  breakage only because nothing had tried an isolated install before.
- **Data Exchange** (`app/lib/data-exchange/`): **not physically
  packageable in its current location.** `core.ts:21` imports
  `../domain/csv`; `formats.ts:23-24` import `../domain/json-format` and
  `../domain/xlsx` — all three live outside `app/lib/data-exchange/`, so
  packing that directory as-is ships a broken package. Proven packageable
  only via a disposable staged copy outside this repo (not committed,
  deleted at session end) that relocates those three files alongside
  `core.ts`/`formats.ts`. **A second, independent defect found and proven
  by a failing-then-passing isolated test**: `DATA_EXCHANGE_REGISTRY`
  (`core.ts:118-129`) hard-codes Tuition360's own dataset ids (`students`,
  `curriculum`, `curriculumContent`, `enrolments`, `lessons`, `reviews`,
  `reports`) — a fictional non-Tuition360 dataset id resolves to `null`
  for every format, even a supported one. The "generic core" is generic in
  code but not in the one piece of exported configuration data that
  decides what it will actually do for a caller.
- **Request Context** (`worker/request-context.ts`): single file, trivial
  to stage; content is domain-neutral (only doc-comment mentions of
  "students"/"guardian" as illustrative examples, no functional coupling).
  **A real, reproduced dependency-declaration defect**: the staged
  package's `"@zeren/reusable-auth": "file:../zeren-reusable-auth.tgz"`
  cannot resolve once the package is installed as a nested dependency
  inside an external consumer — npm resolves a dependency's own `file:`
  specifier relative to *that dependency's* location inside
  `node_modules`, not the consumer's project root, so the relative path
  can never point at the right place from outside this repo. Isolated
  install using only `@zeren/request-context`'s own declared dependency
  fails with `ENOENT`; it only succeeds if the consumer also manually
  installs the `reusable-auth` tarball itself as an unrelated top-level
  dependency — i.e., the declared dependency does not actually make the
  package self-installable. `packages/zeren-reusable-auth.tgz` itself was
  not modified.

### F5 — distribution readiness, per module

**Pagination**
- *Purpose*: bounded cursor-pagination primitives (cursor codec, page-size
  clamp, id-to-row projection).
- *Exports*: one file, named exports only, no `export *`; `package.json`
  `exports` map points at `dist/index.{js,d.ts}` as the sole entrypoint.
  `worker/pagination.ts` re-exporting the whole module is the established,
  intentional single seam — not a deep-import violation.
- *Types*: `dist/index.d.ts` inspected directly — zero Tuition360
  references.
- *Side effects*: verified (not assumed) — the entire file is
  consts/types/functions, no top-level statement executes on import.
  `sideEffects: false` is now declared.
- *Runtime support*: browser / Worker / Node. Uses only `btoa`/`atob`/`URL`
  — ambient globals in all three, confirmed by the module having zero
  runtime dependencies to begin with.
- *Dependencies*: none at runtime; `typescript` is a build-only
  `devDependency`, confirmed absent from the packed tarball.
- *Security contract*: unchanged from the existing table above (owns
  cursor validation/page bounds; consumer owns query scope/authorization).
- *Versioning*: `0.1.0`, pre-1.0, single consumer — breaking changes are
  still cheap. PATCH: a sanitization edge-case fix preserving the API;
  MINOR: an additional optional parameter with a safe default; MAJOR:
  changing `encodeCursor`'s wire format or any exported signature.
- *Remaining debt*: none found this session beyond what's already
  documented (no `PaginatedResponse<T>` envelope, no keyset query builder
  — both deliberate non-goals).

**Test Harness**
- *Purpose*: production-shaped HTTP/SQLite integration-test infrastructure.
- *Exports*: `src/index.mjs` re-exports named symbols only; real consumers
  (5 test files + `scripts/perf/harness.mjs`) import individual `src/*.mjs`
  files directly, a pre-existing convention this session made auditable by
  declaring it explicitly as `exports` subpaths rather than leaving it as
  incidental Node resolution behavior.
- *Types*: none — plain `.mjs` with JSDoc, no `.d.ts` generated. Not a
  defect (JS-only package), but real packaging debt if stronger consumer
  typing is ever wanted.
- *Side effects*: verified none across all 5 source files; `sideEffects:
  false` now declared.
- *Runtime support*: **Node-only, explicitly** (`node:sqlite`). Never
  claims browser/edge. `engines.node >= 22.13.0` now declared, matching
  root.
- *Dependencies*: one real runtime dependency, `jose` (MIT), now correctly
  declared — the F4 fix.
- *Security contract*: "must never enter runtime dependencies/bundles" is
  not just asserted here — `tests/production-bundle-isolation.test.mjs`
  (pre-existing, F3) greps the actual `dist/` build output for
  test-harness-only identifiers and fails the build if any leak in; this
  session additionally grepped `worker/` and `app/` source directly for
  any reference to `zeren-test-harness` and found none outside two READMEs.
- *Versioning*: same posture as Pagination (`0.1.0`, pre-1.0).
- *Remaining debt*: no `.d.ts`; SQLite-only, no Postgres/MySQL (documented
  non-goal, not debt).

**Data Exchange**
- *Purpose*: structured data import/export across pluggable formats and
  application-defined datasets — with the caveat, proven this session, that
  "application-defined" currently means "Tuition360-defined" at the
  registry-data level (see F4 above).
- *Exports*: today's real entrypoint, `core.ts`, is a single file with
  named exports (no `export *`); `formats.ts` is the second public surface
  client-side panels never import directly (confirmed: `grep` shows only
  `core` imported from `app/components/*.tsx`). The *staged* rehearsal
  package's `index.ts` uses `export * from "./core"` / `export * from
  "./formats"` across exactly those two files — acceptable at two files,
  but should become an explicit named re-export list if this module is
  ever really extracted, per 5.2's general guidance.
- *Types*: `DataExchangeRegistry`'s **type** is generic
  (`Readonly<Record<string, DataExchangeCapabilities>>` — confirmed in the
  staged `dist/core.d.ts`), so no Tuition360 dataset id leaks into the
  *type* surface a consumer's compiler sees. The leak is at the **value**
  level only — the literal `DATA_EXCHANGE_REGISTRY` object — which is the
  defect recorded in F4, not a `.d.ts` hard failure under 5.3's literal
  test.
- *Side effects*: verified none across `core.ts`/`formats.ts`/`csv.ts`
  /`xlsx.ts`/`json-format.ts`.
- *Runtime support*: browser / Worker / Node, **subject to adapter
  dependencies** — confirmed honestly, not assumed: no install scripts, no
  native binaries, and the actual `/universal` entry points `xlsx.ts`
  imports contain no `fs`/`child_process`/`net`/`tls` references (checked
  directly in the resolved dependency tree, not inferred from the
  dependency's own README claims).
- *Dependencies*: `read-excel-file`/`write-excel-file` (both MIT per their
  own `package.json`, small, no install scripts) — retained per the
  existing Z7 justification; no evidence surfaced this session to revisit
  that choice.
- *Security contract*: unchanged from the existing table (owns structural
  file bounds, parsing safety, formula-neutral export, redacted parse
  errors; consumer owns authorization/business validation) — reconfirmed
  by this session's formula-injection and prototype-pollution conformance
  tests against the staged, installed artifact (7/7 pass).
- *Versioning*: `0.1.0` if/when extracted; today still internal.
- *Remaining packaging debt (real, not cosmetic)*: (1) physical boundary
  crossing into `app/lib/domain/{csv,xlsx,json-format}.ts` blocks direct
  packing — an F6 move, not done this session; (2) `DATA_EXCHANGE_REGISTRY`
  bakes Tuition360 dataset ids into the core — a real second-app proof
  would need this parameterized (caller-supplied registry) or replaced,
  not merely relocated.

**Request Context**
- *Purpose*: request correlation, safe logging context and redaction
  primitives.
- *Exports*: one file, named exports only.
- *Types*: staged `dist/index.d.ts` inspected — zero Tuition360 references
  beyond illustrative doc-comment examples already present in the source
  (`worker/request-context.ts:55-61`).
- *Side effects*: verified none.
- *Runtime support*: **runtime-independent core, but only once its one
  dependency resolves** — `createRequestId` (the only touchpoint into
  `@zeren/reusable-auth/logging`) is confirmed to be `crypto.randomUUID()`
  only, itself edge/browser/Node-safe; the packaging problem is the
  dependency *declaration*, not the dependency's own runtime behavior.
- *Dependencies*: `@zeren/reusable-auth` — declared, but (see F4) not
  resolvable as an external consumer's transitive install today.
- *Security contract*: unchanged from the existing table (owns
  correlation id derivation and safe request metadata; consumer owns
  audit-event definitions and business-level "slow" thresholds).
- *Versioning*: `0.1.0` if/when extracted.
- *Remaining packaging debt*: (1) not yet its own directory — trivial
  structurally, a straight file move; (2) the `reusable-auth` dependency
  edge needs a real resolution strategy before this package is
  installable outside a monorepo that colocates both tarballs at the
  exact expected relative path — either `reusable-auth` moves to a real
  registry (internal or public) or this package's consumers are told to
  vendor both tarballs together, which is not a "just declare it in
  `package.json`" fix.

### License/attribution note (5.9)

No `LICENSE` file exists at the repository root and no `package.json` in
this repository (root or any `packages/zeren-*`) declares a `license`
field; all are `"private": true`. `jose`, `read-excel-file`, and
`write-excel-file` each declare MIT in their own `package.json`. This is a
factual inventory, not a legal conclusion — a real license/attribution
review is flagged as needed before any of these modules are distributed
outside this repository, and none is performed here.

## F6 — Foundation extraction runbook

Not performed this session — this is the checklist and plan for a future
session, once a second real application exists or extraction is otherwise
deliberately approved.

### 6.1 Extraction checklist (per module)

1. Re-verify Level-3 conformance (boundary test still passes).
2. Pack successfully from the module's real, physical location (not a
   staged copy — for Data Exchange and Request Context this requires the
   physical moves below *first*).
3. Install in isolation outside this repository.
4. Re-confirm zero application-domain imports (source-scan test).
5. Independent test suite runs against the installed artifact.
6. All runtime dependencies declared and self-resolving (no `file:`
   relative paths that only work inside this repo's layout — this
   directly blocks Request Context today, see F4).
7. Public API intentionally exported (named exports, not `export *`
   sprayed across every file).
8. Physically move the source into its real package location.
9. Update Tuition360's own imports to depend on the moved package.
10. Run Tuition360's full regression suite.
11. Integrate a second real application.
12. Run that second application's own conformance suite against the
    package.
13. Only then consider Level 4 — and only for the module(s) that actually
    passed step 12, not the whole inventory by association.

### 6.2 Repository structure options

| Option | Description | Fit here |
|---|---|---|
| A | One `zeren-products` repo containing independent packages | Best fit today |
| B | One repository per package | Premature — 4-5 small packages does not justify per-repo CI/release overhead yet |
| C | Keep packages inside product repositories | What already exists for Pagination/Test Harness (`packages/zeren-*` inside this repo) — the status quo, not a destination |

**Recommendation: Option A**, once a second application exists. Reusable
Auth is precedent for *packaging* (a `.tgz` + subpath exports) but not for
*repository structure* — it was built and versioned outside this
repository already, and this document has no visibility into where. A
single `zeren-products` repo with independent packages (mirroring what
`packages/zeren-*` already looks like internally) keeps CI, versioning,
and issue tracking in one place without forcing lockstep releases (see
6.3), and avoids the coordination cost of Option B for a package count
this small. Revisit Option B only if a package's release cadence or
ownership genuinely diverges enough to need its own CI/permissions.

### 6.3 Versioning model

**Independent versioning per package**, not lockstep. No evidence this
session supports lockstep: Pagination and Data Exchange have already
diverged in maturity (Level 3 vs. the classification each module's own
evidence supports), Test Harness has a real dependency (`jose`) the others
don't, and Request Context depends on a package (`reusable-auth`) none of
the others do. Forcing one version number across all four would either
bump packages with no actual change (noise) or block a ready package
behind an unready one's fix (the actual harm lockstep versioning causes).
Trade-off: independent versioning means a consumer taking multiple Zeren
packages must track compatible versions manually (no single "Zeren
platform version" to point at) — acceptable here since nothing today
implies these packages must be adopted as a set.

### 6.4 Dependency graph

```
reusable-auth       independent (pre-existing, off-limits this session)
pagination          independent, zero deps
data-exchange       independent, real deps: read-excel-file, write-excel-file
request-context     depends on reusable-auth (real, today unresolvable outside this repo — see F4)
test-harness        independent of the above four; one real dep: jose
```

No `zeren-core` is proposed. The one real cross-package edge already
exists (Request Context → Reusable Auth) and is exactly the edge F4 found
broken for external installation — evidence to fix that edge before
proposing any new one, not a reason to add a shared base package.

### 6.5 Second-application graduation checklist

- **Data Exchange**: a real unrelated dataset, actual business validation
  in the second app, at least one real format exercised end-to-end, and —
  given this session's finding — either the second app's dataset id
  appears in a *caller-supplied* registry (proving the registry was
  actually parameterized) or `DATA_EXCHANGE_REGISTRY` is demonstrated to
  move out of the generic core entirely. No core changes for the second
  app's own data shape.
- **Pagination**: a real unrelated ordered/filterable list, stable cursor
  behavior under concurrent inserts, no domain-specific API modification.
- **Test Harness**: the second app's own real integration suite, using its
  own migrations/identity claims/fixtures, with zero changes to
  `packages/zeren-test-harness/src`.
- **Request Context**: the second app's real request/logging flow, with
  the `reusable-auth` dependency-declaration defect actually fixed first
  (a second app hitting the same `ENOENT` is not a second-app proof, it's
  a repeat of this session's finding).

### 6.6 Rejection criteria

A module should **not** graduate if the second-app attempt shows:

- The second app needs a domain concept added to the core (Data Exchange's
  registry problem, if "fixed" by adding the second app's dataset id
  alongside Tuition360's rather than parameterizing the registry, **is
  this failure mode**, not a fix).
- The application has to bypass its own architecture to fit the module.
- The API accumulates app-specific optional parameters instead of staying
  general.
- A hidden runtime assumption surfaces (e.g., an environment global the
  module secretly relied on).
- The security-ownership split (module owns X, consumer owns Y) turns out
  to not hold for the second app.

A failed second-app proof under any of the above is useful evidence and
should be recorded, not hidden or retried until it looks clean.

## Foundation status document (6.7)

| Capability | Maturity | Evidence | Package readiness | Cross-app status | Blocker | Next proof |
|---|---|---|---|---|---|---|
| Reusable Auth | 2 | 16 `worker/*.ts` + 3 `app/*.tsx` + 4 scripts consume it internally | Already packaged (`.tgz` + subpath exports) — precedent, not proof | Unknown outside this repo | No visibility into external consumers | N/A — off-limits to modify |
| Pagination | 3 | `no-domain-import.test.mjs`; 5 real internal consumers via one entrypoint | **Verified this session**: packs and isolation-installs cleanly with zero dependencies | Single-application | None found | A second app's own list endpoint, same contract, zero core changes |
| Data Exchange | 2 (own doc still says "INTERNAL MODULE ONLY") | `data-exchange-boundary.test.mjs`; used by 2 real datasets, 3 formats | **Not pack-ready in current location** — boundary-crossing imports (F4); registry hard-codes Tuition360 dataset ids | Single-application | Physical file boundary + non-parameterized registry | Parameterize or replace `DATA_EXCHANGE_REGISTRY`, then physically consolidate before a second-app attempt |
| Test Harness | 3 | `no-domain-import.test.mjs`, `no-reusable-auth-import.test.mjs`, `production-bundle-isolation.test.mjs` | **Verified this session**: packs and isolation-installs cleanly once `jose` was declared | Single-application | None found | A second app's own HTTP/SQLite integration suite against the installed package |
| Request Context | 2 | `request-context-boundary.test.mjs`; real consumers in `worker/index.ts` etc. | **Not pack-ready** — `reusable-auth` `file:` dependency does not resolve outside this repo (F4, reproduced) | Single-application | Dependency-declaration defect | Fix the `reusable-auth` resolution path (registry or documented vendoring), then re-attempt isolation install |
| Share Links | 1 | Cohesive file, `reportVersionId`-coupled throughout | Not assessed — not a candidate | Single-application | Schema coupling, undecomposed | Deferred |
| Demo Runtime | 1 | `app/lib/runtime/mode.ts`, product-named types | Not assessed — not a candidate | Single-application | Named/typed around the product | Deferred |
| Validation | 0 | Fully scattered per-domain | Not a candidate | N/A | No shared module exists | N/A |
| UI Primitives | 1 | `app/components/ui.tsx`, no folder separation | Not assessed — not a candidate | Single-application | No boundary test, mixed with domain components | Deferred |
| Document Rendering | — (not a capability) | Nothing exists | N/A | N/A | N/A | N/A |

No row above is Level 4. This session's F4 packing/isolation results and F5
distribution-readiness review are additional Level-3-supporting evidence
for Pagination and Test Harness, and a documented reason Data Exchange and
Request Context should **not** be re-labeled Level 3 on the strength of
this session alone (Data Exchange's own doc already says Level 2 and
"INTERNAL MODULE ONLY"; Request Context's own doc-implied classification
is Level 2 for the same `reusable-auth` coupling reason, now additionally
shown to break physical packaging). No module's classification changed as
a result of this addendum.

## F7/F8/F9 — real move, real dependency repair, real re-pack (superseding addendum)

**This section supersedes the "Foundation status document (6.7)" table
above for Data Exchange and Request Context.** F4–F6 correctly found both
not pack-ready; F7/F8/F9 (this session) did the actual repair work F6
scoped as future, then re-ran the full packing/isolation rehearsal against
the real repository locations. Evidence, not repeated task-brief
assumptions:

**F7 — Data Exchange.** `app/lib/domain/{csv,xlsx,json-format}.ts` moved
(git-tracked renames) into `packages/zeren-data-exchange/src/`, alongside a
new generic `core.ts`/`formats.ts`. `DATA_EXCHANGE_REGISTRY` — the
hard-coded Tuition360 dataset-id table F4 found inside the generic core —
was removed from it entirely; every capability-resolution function
(`isDataExchangeFormatEnabled`, `enabledDataExchangeFormats`,
`resolveFormatAdapter`, `readDataExchangeUpload`) now takes a
`DataExchangeRegistry` as an explicit argument. Tuition360's own registry
now lives in `app/lib/data-exchange/registry.ts`, the one place a
Tuition360 dataset id may appear. Verified: `grep` across
`packages/zeren-data-exchange/src/` for `"students"`, `"curriculum"`,
`"curriculumContent"`, `"enrolments"`, `"lessons"`, `"reviews"`, `"reports"`
→ zero matches (checked as quoted string literals, not just import
specifiers — covers error messages, defaults, and prose, per the specific
risk that a stray reference survives a refactor in exactly those places).
A fictional `widgets` dataset resolves real format adapters, round-trips
CSV, and is correctly rejected when unsupported
(`packages/zeren-data-exchange/test/widgets-conformance.test.mjs`, 7
tests, imports nothing from Tuition360).

**F8 — Request Context.** Inspected the one symbol `worker/request-context.ts`
imported from `@zeren/reusable-auth/logging` — `createRequestId`,
implemented as `` `request-${crypto.randomUUID()}` `` with no
authentication semantics. Chose **8.2** (separate the dependency to an
application-level adapter) over 8.3 (fix the `file:` declaration): the
generic correlation/timing/route-classification logic moved to
`packages/zeren-request-context/src/index.ts` with **zero** imports of any
kind (id minting is injected via a `RequestIdFactory` parameter, verified
by a test asserting zero import statements). `worker/request-context.ts`
is now a thin integration layer that supplies `createRequestId` as the
concrete factory — the same function, reused rather than reimplemented,
just injected at the boundary instead of imported inside the generic core.
`worker/request-observability.ts` (structured/redacted log emission via
`createRuntimeLogger`) stays outside the package, as an integration-layer
concern, per the brief's own diagram.

**F9 — real packing/isolation rehearsal, all four modules, real repository
locations, no staged copy:**

| Module | Pack (real location) | Isolated install (fresh, empty `node_modules`, tarball only) | Isolated typecheck | Isolated conformance |
|---|---|---|---|---|
| Pagination | ✅ 5 files, 6.1 kB / 17.4 kB | ✅ 1 package added, zero deps | ✅ neutral consumer, `tsc` clean | ✅ cursor encode/decode, malformed-cursor rejection, page-size clamp, deterministic projection |
| Data Exchange | ✅ 20 files, 23.6 kB / 80.7 kB | ✅ 9 packages added (itself + `read-excel-file`/`write-excel-file` + their own deps, resolved from the registry, not hoisted) | ✅ neutral consumer against `@zeren/data-exchange/core` + `/formats`, `tsc` clean | ✅ neutral `widgets` dataset: CSV round-trip + formula-injection neutralization, XLSX round-trip + structural formula safety, JSON round-trip + prototype-pollution rejection (`__proto__` key), row-count limit enforcement, unsupported-format rejection |
| Test Harness | ✅ 8 files, 7.1 kB / 18.8 kB | ✅ 2 packages added (itself + `jose`) | N/A — plain JS with JSDoc, no `.d.ts`; unchanged from prior Level-3 evidence | ✅ fictional `owners`/`widgets` schema: temp SQLite + caller-supplied migration, D1-shaped adapter, query counter, foreign-key integrity check (clean passes, violation throws), JWKS-backed identity token + authenticated-request construction |
| Request Context | ✅ 5 files, 4.2 kB / 13.1 kB | ✅ 1 package added, **zero runtime dependencies** (no `reusable-auth` installed, none needed) | ✅ neutral consumer with an injected `RequestIdFactory`, `tsc` clean | ✅ request-id propagation/minting, route-class path-parameter collapsing, context build + elapsed-time measurement |

Confirmed for every row above, by direct inspection of each `.tgz`'s
contents: no test DBs, fixtures, `.env`, secrets, Tuition360 application
files, migrations, screenshots, logs, or absolute source-tree paths (`grep`
for `/home/user/tuition360` across all four extracted archives → zero
matches). No symlinks in any isolated install's `node_modules/@zeren/*`
(confirmed by `find -type l` and `realpath`); no package-lock entry
references the source repository path. No install/postinstall/preinstall
script in any of the four `package.json`s or their direct dependencies. No
Node-only API (`fs`, `child_process`, `net`, `tls`) in any built runtime
package's `dist/*.js` (Pagination, Data Exchange, Request Context — Test
Harness remains declared Node/test-only, unchanged). Production and demo
builds confirmed via direct `grep` of `dist/client/**/*.js` to carry zero
occurrences of `read-excel-file`, `readSheet`, `writeXlsxFile`, or
`zeren-test-harness` — the browser-bundle isolation both modules always
claimed is proven, not assumed.

**Test count**: focused suites all green; full suite grew from the F1–F6
baseline of 710/710 to **719/719** after F7 (+6) and F8 (+3), with the
increase fully accounted for: F7 added `packages/zeren-data-exchange/test/{no-domain-import,widgets-conformance}.test.mjs`
(2 + 7 tests) and consolidated `tests/data-exchange-boundary.test.mjs` from
8 tests to 5 (net +6); F8 added
`packages/zeren-request-context/test/no-domain-import.test.mjs` (2 tests)
and one new test in `tests/request-context-boundary.test.mjs` (net +3).
`npx tsc --noEmit`, `npm run lint` (0 errors / 2 known generated-file
warnings), `npm run build`, `npm run build:demo`, and
`npm audit --omit=dev` (0 vulnerabilities) all reconfirmed clean after a
fresh `npm ci`.

**Updated classification** (supersedes the 6.7 table for these two rows):
Data Exchange and Request Context are now **Level 3** — package-ready
internal reusable boundary, real-location pack/install/typecheck/
conformance all pass in isolation, no staged copy used anywhere in this
session. Per the maturity rule that governs this entire document, **no
module is Level 4**: there is still no second real application consuming
any of these four packages. The correct wording for all four remains
exactly: "Package-ready internal reusable boundary, awaiting second real
application proof."
