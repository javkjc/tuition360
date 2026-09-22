# Test Harness: extraction boundary and classification

Mirrors `docs/implementation/DATA_EXCHANGE_BOUNDARY.md` and
`docs/implementation/REQUEST_CONTEXT.md` — this repository's convention for
recording a module's boundary decision as a standalone doc, not folded into
its README.

## Classification: **A. Internal test infrastructure**

Given single-application usage throughout, this is the conservative and
accurate call — see the full maturity model and evidence in
`docs/implementation/ZEREN_FOUNDATION.md`. `@zeren/test-harness` is judged
**Level 3** on that model ("clean reusable boundary, ready for second-app
proof"), which corresponds to classification **A** here, not B: nothing in
this repository has ever imported it from outside Tuition360, so "proven
reusable boundary — needs second app" (B) would overstate what's known, and
"ready for external package" (C) or "design needs revision" (D) don't apply
to a module with real, passing boundary tests and no known structural
problem.

### Why A and not B

B implies the boundary has already been exercised by something other than
this repository's own conservatism — e.g. a second internal team or a
staged extraction. Nothing like that exists here. The distinction that
matters: this package's *isolation* is proven (two real, passing,
regression-tested static-import-scan tests — see below), but its
*reusability* is not, because reusability can only be demonstrated by an
actual second consumer, which doesn't exist. A is simply the honest label
for "well-isolated, single-consumer, internal."

### Evidence for the Level-3 / classification-A call

- **Zero domain coupling, enforced.** `test/no-domain-import.test.mjs`
  regex-scans every file under `src/` for Tuition360-entity-shaped import
  specifiers (students, guardians, curricula, enrolments, lessons,
  reviews, reports, and — extended in Z8 — application UI code:
  `app/components`, any `.tsx` file) and fails if one appears; a second
  test in the same file asserts `src/` imports *only* node built-ins,
  local files, and `jose`. Both passed before and after this session's
  changes.
- **Zero `@zeren/reusable-auth` coupling, enforced.**
  `test/no-reusable-auth-import.test.mjs` does the same scan for that
  package's import specifiers. This is a stronger isolation claim than
  Request Context or Data Exchange can make — see
  `docs/implementation/ZEREN_FOUNDATION.md`'s error/config/coupling notes.
- **Explicit configuration, no hidden state.**
  `createTestDatabase({ migrationsDir, migrationFiles, location,
  bootstrapSql })` takes every Tuition360-specific detail as a parameter;
  nothing is read from an environment variable or a module-level global.
  Confirmed unchanged after Z8's edits.
- **SQLite only, stated plainly.** Built on `node:sqlite`'s `DatabaseSync`
  and a D1-shaped adapter over it. No Postgres/MySQL code exists anywhere
  in this package, and the README now says so explicitly (Z8) rather than
  leaving it implicit.
- **Real, growing internal usage.** One direct Tuition360 adapter
  (`scripts/perf/harness.mjs`) reused by ~10 test files, plus, as of Z8,
  five more test files (`tests/t6-api.test.mjs`, `tests/t7-api.test.mjs`,
  `tests/t11-golden-journey.test.mjs`, `tests/access-scope.test.mjs`,
  `tests/t6-migration-provenance.test.mjs`) migrated directly onto the
  package's own exports, plus `tests/support/actors.mjs`, a new
  Tuition360-specific layer built *on top of* this package rather than
  inside it.
- **No speculative surface.** Z5 declined to build
  `runConcurrent`/`withFailureInjection` helpers for lack of real
  duplication to extract from; Z8 re-checked this while migrating five more
  suites and reaffirmed the same conclusion (see the package README's
  Non-goals). A module padded with unused generic-sounding API would be a
  worse Level-3 candidate, not a better one — genericity earned from real
  duplication, not anticipated.

### What would move this to Level 4 / classification B

A second application (inside or outside this repository, but visible to
whoever is assessing it) actually importing `@zeren/test-harness` and
building its own HTTP→SQLite integration suite on it, unmodified — see the
second-application proof plan in `docs/implementation/ZEREN_FOUNDATION.md`.
Until that exists, classification A stands.
