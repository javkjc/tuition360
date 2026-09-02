# Tuition360 Phase T1 Gate Review

- recommendation: REJECT
- reviewMode: read-only final gate audit
- reviewedAt: 2026-09-02 Asia/Singapore
- repository: `/Users/javk/projects/tuition360`
- baseline: `b46cbf6` (`main`, `origin/main`)
- worktree: uncommitted T1 implementation; 25 tracked files modified and 5 T1 files untracked

## Original intent

Independently determine whether the current Phase T1 implementation is safe at the production boundary without editing implementation files, deploying, creating resources, or committing. The requested review areas are Worker authorization before body parsing, the permission matrix, normalized D1 persistence and migrations, optimistic writes, cross-student and curriculum-version isolation, reusable audit/logging/security integration, `/api/state`, demo independence, and validation evidence.

## Desired outcome

A production-ready T1 increment in which unauthorized or cross-origin requests are rejected before request-body processing; every route uses the documented permission; D1 migrations and normalized persistence preserve relationships and immutable history; stale or unversioned writes cannot overwrite current state; student and curriculum-version data cannot cross scopes; successful mutations are durably audited and failures are safely correlated; `/api/state` is explicitly controlled; and the demo build remains backend/auth independent. Validation must provide credible behavioral evidence rather than implementation-mirroring or deletion-only tests.

## Success criteria used

- C1: Worker T1 mutations authorize and enforce same-origin before parsing the request body.
- C2: T1 routes enforce the documented read/manage permission matrix.
- C3: D1 schema, migrations, normalized repository writes, and optimistic concurrency preserve data and reject stale writes.
- C4: Student/guardian/enrolment operations prevent cross-student substitution and preserve exact curriculum-version pinning/history.
- C5: T1 production reads/writes use the reusable auth, security-header, request-ID, logging, and audit boundaries without exposing sensitive values.
- C6: A mutation reported as failed must not leave a committed, unaudited domain change; successful production changes must have their corresponding durable application audit record.
- C7: `/api/state` is not used by the current production client and remains explicitly deprecated and protected until removal is authorized.
- C8: The demo build is independent of D1, Access, secrets, and reusable server-auth code.
- C9: Validation artifacts credibly exercise the production boundary and do not create false confidence through tautological, implementation-mirroring, deletion-only, or removal-only tests.

## Blockers

### B1 — optimistic concurrency is optional at the HTTP boundary

- violatedCriterion: C3
- observation: `expectedRevision()` returns the freshly read server revision whenever the client omits the field or supplies an invalid value. The handler then passes that server revision to `replaceResource`, so an unversioned/stale client can avoid the intended conflict contract and overwrite the latest resource instead of receiving `400` or `409`.
- evidencePointer: `worker/t1-api.ts:49-52`, `worker/t1-api.ts:175-180`; contrast the client contract at `app/data/remote-storage.ts:164-166` and the repository's correct strict comparison at `worker/repositories/d1-edutrack-repository.ts:202-214`.
- reproductionBasis: direct control-flow inspection. `body === null`, missing `expectedRevision`, a string, a negative number, or a non-integer all select `before.revision`; no T1 API test covers these cases.
- requiredResolution: require a non-negative integer revision in every mutation DTO and reject missing/invalid values before domain mutation; retain `409` for a valid but stale revision. Add an authorized HTTP-level test proving missing/invalid revisions fail and stale revisions conflict.

### B2 — domain state commits before its audit record

- violatedCriterion: C6
- observation: `replaceResource()` commits the normalized resource first, then `recordApplicationAuditEvent()` is awaited. If audit persistence fails, the catch returns `500 t1_mutation_failed`, but the domain revision and data are already committed and the required success audit is absent. Retrying a create can duplicate the operation; retrying an update observes unexpected state.
- evidencePointer: `worker/t1-api.ts:175-190`, especially persistence at line 179 and audit at line 183; `worker/repositories/d1-edutrack-repository.ts:255-267` shows the resource batch has already completed before control returns.
- reproductionBasis: direct operation-order inspection. There is no shared D1 batch/transaction spanning the resource revision, domain rows, and application audit insert, and no compensating/failure audit path. No test injects an audit failure after a successful D1 write.
- requiredResolution: make domain persistence and its success audit atomic in one D1 transactional batch, or adopt an explicitly durable outbox/fail-closed design that cannot return a failed response after an unaudited commit. Add an integration test with audit persistence failure injection.

## User outcome review

FAIL. The feature surface and domain commands are present, builds and current tests are green, and the principal student/version isolation checks appear sound. However, the shipped HTTP mutation boundary does not actually require optimistic revision evidence, and a production audit failure can produce committed unaudited state while reporting the operation failed. Those are direct regressions against the requested production boundary and audit guarantees.

## Area results

| Area | Result | Evidence |
| --- | --- | --- |
| Auth before body parsing | PASS | `worker/t1-api.ts:255-267` and `296-301` authorize before `request.json()`; `tests/t1-api.test.mjs` confirms unauthenticated/cross-origin rejection, though its body-parsing assertion is narrow. |
| Permission matrix | PASS | `worker/t1-api.ts:209-310`; students use `students.read/manage`, enrolments use `enrolments.read/manage`; manifest defaults and registry tests pass. |
| D1 migrations/schema | PASS locally | Migrations `0001` -> `0002` -> `0003` applied to in-memory SQLite; `foreign_key_check` returned no rows; guardian metadata columns and indexes exist. No remote/local Wrangler D1 migration was applied. |
| Optimistic writes | FAIL | Repository compares revisions, but the HTTP boundary substitutes the current revision for missing/invalid client input (B1). |
| Cross-student isolation | PASS with limits | Service checks guardian association; student reads filter guardians/enrolments; domain validation checks lesson, assessment, review, report, share, and decision scope. Focused tests pass. |
| Curriculum-version isolation | PASS | Enrolment creation checks definition/version ownership; updates do not accept a version; immutable transition validation and focused tests pass. |
| Audit/logging/security | FAIL | Reusable authorization, same-origin, redacted logger, request IDs, and response security headers are integrated; audit durability/order fails B2. |
| `/api/state` status | PASS transitional | No `RemoteStorageAdapter` caller; route remains protected, deprecated, and emits `Deprecation`/`Sunset` headers. Removal is still explicitly deferred. |
| Demo independence | PASS | Demo build passes; bundle regression scan passes; `wrangler.demo.jsonc` has no production bindings or Access values. |
| Validation artifacts | NEEDS REVIEW | Current suite is green, but no T1 code-review report, manual QA matrix, executor evidence bundle, or notepad was found. No authorized T1 mutation, real D1 endpoint, audit failure, or malformed/missing revision test exists. |

## Direct remove-ai-slops / programming pass

- Production modules are oversized: `app/services/edu-track-service.ts` is 1011 lines, `worker/repositories/d1-edutrack-repository.ts` 468, and `worker/t1-api.ts` 324. The T1 change adds 317 lines to the already oversized service. This is maintenance burden under the programming/remove-ai-slops criteria, but is a NOTE rather than a blocker because no stated T1 criterion imposes a module-size limit.
- `tests/t1-api.test.mjs` has three negative authorization tests only. The test named “authorize before parsing” uses valid JSON and proves a 401 response, not that body parsing was impossible; direct source order supplies the missing proof for C1, so this is a NOTE rather than a blocker.
- `tests/d1-repository.test.mjs` uses a hand-built SQL fake that mirrors selected SQL strings and always reports successful batches. It cannot establish SQLite constraints, atomic batch rollback, or production D1 behavior. The separate in-memory SQLite migration rehearsal partially closes schema syntax/shape risk, but not repository transaction behavior.
- No deletion-only, removal-only, prompt/prose-pin, or tautological T1 test was found. The demo bundle scan is a legitimate negative artifact check because bundle contents are the delivered contract, though it does not prove runtime production isolation.
- Boundary parsing is manual and permissive rather than schema-based; invalid update scalar types are normalized to empty strings and deferred to domain validation. This adds complexity but did not produce a criterion-linked failure in the inspected commands.
- No T1 code review report exists that explicitly records programming and remove-ai-slops/overfit coverage. Per the gate policy, the direct pass above was used; absence is retained as an evidence gap, not an independent blocker.

## Reproduced checks

- `npm run typecheck`: PASS.
- `npm run lint`: PASS with two pre-existing generated declaration warnings and zero errors.
- `npm test`: PASS; 53 typed/domain/API tests plus 14 rendered HTML tests, zero failures. The command also rebuilt the demo bundle.
- `npm run build`: PASS in production mode; no deployment was performed.
- `git diff --check`: PASS.
- SQLite in-memory migration chain `0001_edutrack_snapshots.sql`, `0002_tuition360_normalized.sql`, `0003_student_guardian_metadata.sql`: PASS; no foreign-key-check rows.
- Demo output scan in `tests/config-isolation.test.mjs`: PASS during `npm test`.

## Checked artifact paths

- `README.md`
- `docs/API_PERMISSIONS.md`
- `docs/ARCHITECTURE.md`
- `docs/AUTH_INTEGRATION.md`
- `docs/DEPLOYMENT.md`
- `docs/DOMAIN_INVARIANTS.md`
- `docs/PORTFOLIO_MODE.md`
- `worker/index.ts`
- `worker/t1-api.ts`
- `worker/session-api.ts`
- `worker/domain-validation.ts`
- `worker/integration/access-control/application-manifest.ts`
- `worker/integration/access-control/route-guard.ts`
- `worker/repositories/d1-edutrack-repository.ts`
- `app/data/api-contract.ts`
- `app/data/remote-storage.ts`
- `app/data/repository.ts`
- `app/data/storage.ts`
- `app/services/edu-track-service.ts`
- `db/schema.ts`
- `migrations/0001_edutrack_snapshots.sql`
- `migrations/0002_tuition360_normalized.sql`
- `migrations/0003_student_guardian_metadata.sql`
- `tests/t1-api.test.mjs`
- `tests/t1-domain.test.mjs`
- `tests/d1-repository.test.mjs`
- `tests/config-isolation.test.mjs`
- `tests/state-api.test.mjs`
- `package.json`
- complete worktree diff against `b46cbf6`

## Exact evidence gaps

- No original Phase T1 brief/success-criteria artifact was found; criteria above are derived directly from the audit request and repository documentation.
- No T1 executor evidence directory or report was found.
- No T1 code-review report was found.
- No T1 manual QA matrix was found.
- No T1 notepad path was found.
- No authenticated/authorized HTTP-level T1 mutation test exists.
- No test proves missing or malformed `expectedRevision` is rejected.
- No test proves stale revisions return `409` through `handleT1Request`.
- No test covers application-audit failure after a successful resource write.
- No real D1 repository integration test executes the generated D1 statements; the current fake mirrors only selected SQL behavior.
- No local Wrangler D1 migration rehearsal or authenticated deployed-runtime evidence was produced in this read-only audit.

## Notes

- `/api/state` is still shipped. This is not a blocker because current documentation explicitly defines it as a protected, deprecated rollback path pending authenticated consumer verification.
- Production bundle presence of reusable auth and placeholder production configuration is expected; demo independence was evaluated against the demo build produced by `npm test`, not the subsequent production build.
- No deploy, Cloudflare resource creation, migration application, or commit occurred.
