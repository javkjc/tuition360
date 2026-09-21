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
  and seed data.
- **Not coupled to `@zeren/reusable-auth`.** It understands the generic
  concept of "a signed identity token verified against a JWKS endpoint,"
  not that package's internals, and never imports it. See
  `test/no-reusable-auth-import.test.mjs`.
- **Not a migration runner.** It applies migration files a caller supplies,
  in the order given; it does not discover, order, or generate migrations.
- **Not a framework.** No plugin system, no fixture DSL, no speculative
  `runConcurrent`/`withFailureInjection` helpers — Tuition360's own
  concurrency tests (`tests/s3-stability.test.mjs`) use plain
  `Promise.all`, which is already idiomatic and not meaningfully
  duplicated, so no wrapper was built for it. See the Z5 report for why.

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

`tests/t2-integrity-sqlite.test.mjs` was migrated as the representative
example of pulling an independently-duplicated (not shared-harness-based)
suite onto this package — see its `d1`/migration-application setup, now
delegating to `createTestDatabase`/`sqliteD1Adapter`, and its repeated
`PRAGMA foreign_key_check` assertions, now `assertNoForeignKeyViolations`.

## Remaining harness debt

Not migrated in this session (see the Z5 report for the full file-by-file
classification): `tests/t4/t5/t6-integrity-sqlite.test.mjs`,
`tests/t6-migration-provenance.test.mjs`, `tests/h2-migration-shared.mjs`
and its `h2-migration-upgrade-*` consumers, `tests/backup-restore.test.mjs`,
`tests/t7-api.test.mjs`, `tests/staff-identity.test.mjs`,
`tests/access-scope.test.mjs`, `tests/student-guardian-validation.test.mjs`,
`tests/students-pagination.test.mjs`, `tests/dashboard-activity-bounded.test.mjs`,
`tests/review-scaffold-organic-flow.test.mjs`, and `tests/t9-report-sharing.test.mjs`
each still duplicate some subset of database/migration/integrity setup
independently. They are mechanically similar candidates for the same
migration, deliberately left for a follow-up session rather than rewritten
in one risky sweep here (per the Z5 brief).

## Future candidates

Not built, and not planned unless real duplication shows up:

- `withFailureInjection` — no existing test injects a generic storage
  failure today; nothing to extract from yet.
- A fixture-registration DSL — every domain fixture Tuition360 tests need
  (a student, a completed screening, a golden-journey enrolment) stays in
  Tuition360's own test helpers, not here.
