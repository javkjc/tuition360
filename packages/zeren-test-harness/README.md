# @zeren/test-harness

Generic real-HTTP / real-migrated-SQLite test infrastructure, extracted from
`scripts/perf/harness.mjs`, which ~9 Tuition360 test suites already shared
before this module existed, and from the near-identical (but independently
copy-pasted) database/integrity scaffolding duplicated across roughly a
dozen more. This is not new code — it's the same mechanism with a clean
boundary drawn around it, mirroring `@zeren/pagination`'s extraction.

## Purpose

Give any application whose tests run real route handlers against a real,
migrated SQLite database (rather than mocks) one place to get:

- a temporary SQLite database with an application's own migration files applied, in order, each transactional (`createTestDatabase`)
- a D1-shaped adapter over that database, so worker code written against the D1 interface runs unchanged in tests (`sqliteD1Adapter`)
- a query counter for asserting bounded query counts (`withQueryCounter`)
- foreign-key integrity assertions (`assertNoForeignKeyViolations`)
- test-identity JWT signing and JWKS-endpoint mocking, so a real signed
  token goes through the exact verification path production uses
  (`generateTestKeyPair`, `signTestIdentityToken`, `mockJwksEndpoint`)
- construction of an authenticated `Request` on whatever header an
  application's identity provider uses (`createAuthenticatedRequestFactory`)

## Non-goals

- **Not a fixture library.** It has no concept of a Student, a Curriculum,
  a role, a permission, or any other domain or auth-provider concept. An
  application supplies its own migration files, JWT claims, header name,
  and seed data. See `tests/support/actors.mjs` for Tuition360's own
  fixture layer, which sits above this package, never inside it.
- **Not coupled to `@zeren/reusable-auth`.** It understands the generic
  concept of "a signed identity token verified against a JWKS endpoint,"
  not that package's internals, and never imports it. See
  `test/no-reusable-auth-import.test.mjs`.
- **Not a migration runner.** It applies migration files a caller supplies,
  in the order given; it does not discover, order, or generate migrations.
- **SQLite only.** Built on `node:sqlite`'s `DatabaseSync` and D1's query
  shape. There is no Postgres or MySQL support, and none is implied by
  anything in this package's API — don't claim otherwise when describing
  it.
- **Not a framework.** No plugin system, no fixture DSL.
- **No `runConcurrent`/`withFailureInjection` helpers — reassessed in Z8,
  decision unchanged.** Z5 investigated this and found nothing to extract:
  Tuition360's one real concurrency test
  (`tests/s3-stability.test.mjs`) uses plain `Promise.all`, which is
  already idiomatic. Z8 re-checked this by migrating five more suites onto
  this package (`tests/t6-api.test.mjs`, `tests/t7-api.test.mjs`,
  `tests/t11-golden-journey.test.mjs`, `tests/access-scope.test.mjs`,
  `tests/t6-migration-provenance.test.mjs`) and by re-reading every
  remaining unmigrated file for a genuine concurrency/idempotence pattern
  (not just "many rows written," but concurrent writes or an injected
  failure asserted against). None of the candidates found one:
  `tests/review-scaffold-organic-flow.test.mjs`'s "idempotent re-entry" is
  a single sequential call repeated twice, not a concurrency test, and its
  one `Promise.all` combines two independent read revisions, not a race.
  No test anywhere injects a generic storage failure. The Z5 decision
  stands: nothing to extract yet, and a speculative helper with no real
  call site would be exactly the kind of framework surface this package
  deliberately avoids.

## Public API

```js
// database.mjs
export async function createTestDatabase({ migrationsDir, migrationFiles, location, bootstrapSql }): Promise<DatabaseSync>;
export async function applyMigrationFile(database, migrationFilePath): Promise<void>;

// d1-adapter.mjs
export function sqliteD1Adapter(database): D1Like;
export function withQueryCounter(d1): { d1: D1Like, state: { count: number, log: string[] } };

// integrity.mjs
export function foreignKeyViolations(database): unknown[];
export function assertNoForeignKeyViolations(database, message?): void; // throws on violation

// identity.mjs
export async function generateTestKeyPair(): Promise<{ privateKey, publicKey }>;
export async function signTestIdentityToken(privateKey, { claims, issuer, audience, issuedAt?, expiresAt? }): Promise<string>;
export async function mockJwksEndpoint(jwksUrl, publicKey): Promise<() => void>; // returns a restore function

// http.mjs
export function createAuthenticatedRequestFactory({ baseUrl, authHeaderName, tokenProvider, originHeaderValue? }): (method, path, body?) => Promise<Request>;
```

## Tuition360 integration

`scripts/perf/harness.mjs` is Tuition360's adapter: it supplies the
migration file list, the permission strings, the seed-database write path,
and the Cloudflare-Access-shaped claims/header name, and delegates the
generic mechanics above to this package. Its exported function names and
signatures are unchanged, so none of its ~9 existing consumers
(`tests/import-export-api.test.mjs`, `tests/curriculum-import.test.mjs`,
`tests/t11-golden-journey.test.mjs`, and others) needed to change.

`tests/t2-integrity-sqlite.test.mjs` was migrated (Z5) as the
representative example of pulling an independently-duplicated (not
shared-harness-based) suite onto this package — see its
`d1`/migration-application setup, delegating to
`createTestDatabase`/`sqliteD1Adapter`, and its repeated
`PRAGMA foreign_key_check` assertions, now `assertNoForeignKeyViolations`.
Re-checked in Z8: it was already fully on the harness with no leftover
inline pattern, so nothing further changed there.

Z8 migrated five more representative suites onto this package, one per
test class: `tests/t7-api.test.mjs` (standard API/domain test),
`tests/access-scope.test.mjs` (IDOR/cross-teacher authorization-boundary
test), `tests/t6-migration-provenance.test.mjs` (migration/integrity
test), `tests/t11-golden-journey.test.mjs` (golden-journey/long-workflow
test), and `tests/t6-api.test.mjs` (a second, mechanically-identical
standard API test, migrated alongside t7 since the change was purely
plumbing). Each swapped its own `DatabaseSync` + migration loop +
hand-rolled D1 adapter for `createTestDatabase`/`sqliteD1Adapter` (and, for
the migration-only file, `applyMigrationFile` directly) without changing
any assertion. `tests/support/actors.mjs` (new in Z8) factors out the
`@zeren/reusable-auth`-authorization-table D1 stub that four of those five
files duplicated byte-for-byte — it is Tuition360/reusable-auth-schema
specific, so it lives in `tests/`, not here.

## Remaining harness debt

Not migrated in Z8 (see the Z5/Z8 reports for the full file-by-file
classification): `tests/t4/t5/t6-integrity-sqlite.test.mjs` (each carries
its own query-counting/failure-injection D1 wrapper beyond what
`sqliteD1Adapter`/`withQueryCounter` expose today — swapping them in place
is a real behavioral judgement call, not mechanical, so left for a
follow-up), `tests/h2-migration-shared.mjs` and its
`h2-migration-upgrade-*` consumers, `tests/backup-restore.test.mjs`,
`tests/staff-identity.test.mjs`, `tests/student-guardian-validation.test.mjs`
(general field-validation tests, not the IDOR-class match), `tests/students-pagination.test.mjs`,
`tests/dashboard-activity-bounded.test.mjs`,
`tests/review-scaffold-organic-flow.test.mjs`, and
`tests/t9-report-sharing.test.mjs`, `tests/t10-curriculum-admin.test.mjs`
each still duplicate some subset of database/migration/integrity setup
independently. They remain mechanically similar candidates for the same
migration, deliberately left rather than rewritten in one risky sweep —
per the Z5/Z8 briefs' guidance to migrate a small representative set, not
chase 19/19.

## Classification (Z8, 8.12)

See `docs/implementation/TEST_HARNESS_BOUNDARY.md` for the maturity-level
classification and justification, mirroring
`docs/implementation/DATA_EXCHANGE_BOUNDARY.md` and
`docs/implementation/REQUEST_CONTEXT.md`.

## Future candidates

Not built, and not planned unless real duplication shows up:

- `withFailureInjection` — no existing test injects a generic storage
  failure today; nothing to extract from yet.
- A fixture-registration DSL — every domain fixture Tuition360 tests need
  (a student, a completed screening, a golden-journey enrolment) stays in
  Tuition360's own test helpers, not here.
