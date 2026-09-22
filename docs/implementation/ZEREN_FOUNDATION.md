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
Generic Zeren module (packages/zeren-pagination, packages/zeren-test-harness, app/lib/data-exchange/core.ts, worker/request-context.ts)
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
| Data Exchange | 2 | Real boundary test (`tests/data-exchange-boundary.test.mjs`) and a clean explicit format-adapter registry (CSV/XLSX/JSON), used by two real datasets across three formats — but the module's own doc (`docs/implementation/DATA_EXCHANGE_BOUNDARY.md`) explicitly self-declares "INTERNAL MODULE ONLY," which this document honors rather than second-guessing. |
| Test Harness | 3 | The cleanest module in the inventory: zero domain coupling *and* zero `@zeren/reusable-auth` coupling, both enforced by real tests (`no-domain-import.test.mjs`, `no-reusable-auth-import.test.mjs`), migration files/dir passed as explicit constructor params (no hardcoded Tuition360 migration names), SQLite-only and says so. One direct consumer file plus an adapter (`scripts/perf/harness.mjs`) reused by ~10 more, plus five test files migrated onto it directly in this session. |
| Request Context | 2 | Small (130 lines across two files), real consumers inside one app (`worker/index.ts`, `session-api.ts`, `parent-report.ts`, `route-guard.ts`), a real fixed security vulnerability behind it (guardian bearer-token path-leak into logs) — but legitimately depends on `@zeren/reusable-auth` (not claimed independent, unlike Test Harness) and its own doc self-declares "INTERNAL MODULE ONLY." Had no boundary test until this session (`tests/request-context-boundary.test.mjs`, added in Z9). |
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

Only Pagination and Test Harness are classified Level 3 in this session;
Data Exchange is the strongest Level-2 candidate. Proof plans for those
three:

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
- **Data Exchange** (forward-looking, not yet Level 3): use the same
  `DataExchangeFormatAdapter` contract and `core.ts` capability registry
  for a second application's CSV/XLSX import of an unrelated dataset.
  Success would be adding a new format-adapter-conforming module without
  touching `core.ts`; this would also be the point at which "INTERNAL
  MODULE ONLY" in its own doc should be revisited.

Request Context, Share Links, and Document Rendering are not proof-plan
candidates yet: Request Context is Level 2 and depends on
`@zeren/reusable-auth`, so a proof plan would need to first decide whether
a second application also depends on that package; Share Links is
schema-coupled and undecomposed; Document Rendering does not exist.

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
