# Phase T3 Lesson Delivery — manual QA matrix

Audit date: 2026-09-04 (Asia/Singapore)
Checkout: `/Users/javk/projects/tuition360`
Mode: read-only; no product files, tests, migrations, or implementation files were changed. Evidence records were written under the caller evidence directory as required.

## surfaceEvidence

| scenario id | criterion reference | surface | exact invocation | verdict | artifactRefs |
|---|---|---|---|---|---|
| T3-S01 | Migrated SQLite integrity suite / 19 migrated-SQLite tests | Node test runner + in-memory SQLite | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --test tests/t2-integrity-sqlite.test.mjs` | PASS | A01 |
| T3-S02 | T2 lesson domain/API/remote persistence regression | Node test runner | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --test tests/t2-domain.test.mjs tests/t2-api.test.mjs tests/t2-remote-storage.test.mjs tests/d1-repository.test.mjs` | PASS | A02 |
| T3-S03 | Production-mode build | Vinext production build | `rtk npm run build` | PASS | A03 |
| T3-S04 | Type correctness | TypeScript compiler | `rtk npm run typecheck` | PASS | A04 |
| T3-S05 | Lint | ESLint | `rtk npm run lint` | PASS with 2 warnings | A05 |
| T3-S06 | Final lesson ordering: final review/report must own terminal completion | In-memory domain runtime | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --input-type=module - <<'NODE' ... NODE` (seed ENR-j-2; complete orders 7-12; inspect enrolment/review/report state) | FAIL | A06 |
| T3-S07 | Partial initialization must resume with one current lesson | In-memory domain runtime | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --input-type=module - <<'NODE' ... NODE` (remove ENR-j-2-LES-07; call `startEnrolment("ENR-j-2")`; inspect statuses) | FAIL | A07 |
| T3-S08 | Final lesson mechanics and complete idempotence | In-memory domain runtime | Same external driver as T3-S07 (fresh ENR-k-2; complete all 16; repeat final completion; deep-compare snapshot) | PASS for 16/16 mechanics and repeat no-op; overall T3 terminal ordering remains FAIL | A07 |
| T3-S09 | Lesson-specific audit atomicity | Migrated SQLite through D1 repository | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --input-type=module - <<'NODE' ... NODE` (fresh start + missing audit table) | PASS | A08 |
| T3-S10 | Direct persistence lifecycle boundary | Migrated SQLite through D1 repository | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --input-type=module - <<'NODE' ... NODE` (persist upcoming lesson as completed) | FAIL | A09 |
| T3-S11 | Authenticated deployed D1 behavior | Cloudflare Access + deployed Worker/D1 | Not run: no authorized endpoint/session/target; no remote or deployment action attempted | FAIL / blocker | A10 |

## adversarialCases

| scenario id | criterion reference | adversarial class | expected behavior | verdict | artifactRefs |
|---|---|---|---|---|---|
| T3-A01 | T3-INIT-RETRY | Repeated start | A fully initialized in-progress enrolment is a no-op: no duplicate sessions, activities, audit event, or revision bump | PASS | A01 |
| T3-A02 | T3-INIT-02 | Partial initialization with current row missing | Repair all missing rows and leave exactly one valid current lesson so delivery can resume | FAIL: 12 rows exist but `currentOrders=[]` | A07 |
| T3-A03 | T3-HISTORY-01 | Completed-history preservation | Existing completed lesson rows and immutable planned snapshots remain unchanged through start/other-lesson completion | PASS | A01, A02 |
| T3-A04 | T3-CAS-01 | Stale revisions | Reject stale lesson/enrolment revisions without applying the mutation | PASS | A01 |
| T3-A05 | T3-SCOPE-01 | Cross-enrolment swap | Reject a lesson whose enrolment identity is changed to another enrolment | PASS | A01 |
| T3-A06 | T3-SCOPE-02 | Cross-student swap | Reject a lesson whose student identity is changed to another student | PASS | A01 |
| T3-A07 | T3-SCOPE-03 | Cross-template/curriculum swap | Reject a lesson template from another curriculum version or wrong order | PASS | A01, A02 |
| T3-A08 | T3-IDEMP-01 | Repeated complete | Repeating completion is a no-op: no duplicate activity, no reopened next lesson, no progress corruption | PASS for service mechanics; final terminal ordering still fails | A01, A07 |
| T3-A09 | T3-AUDIT-01 | Audit rollback | Audit failure rolls back lesson rows, enrolment changes, activities, and revisions atomically | PASS | A08 |
| T3-A10 | T3-COMP-01 | Final lesson behavior | Last lesson leaves enrolment for final review/report; only successful final review/report sets completed | FAIL: lesson 12 set enrolment `completed`, final review remained due, completion reports=0 | A06 |
| T3-A11 | T3-PROGRESS-01 | Progress save | Partial progress updates the open current lesson, records activity, preserves status, and remains readable | PASS | A01, A02 |
| T3-A12 | T3-STATE-01 | Direct repository lifecycle bypass | Persistence boundary must reject an upcoming -> completed write and contradictory lesson state | FAIL: direct repository returned revision 2 and stored `completed` | A09 |
| T3-A13 | Live deployment criterion | Authenticated live D1 | Execute with real Access identity against a named non-production deployment and verify read/write/read-back | FAIL / untested blocker: missing target and credentials | A10 |

## artifactRefs

| id | kind | description | path |
|---|---|---|---|
| A01 | test transcript | Exact migrated-SQLite command; 19/19 tests passed, including T3 persistence/retry/scope/rollback cases | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-migrated-sqlite.log` |
| A02 | test transcript | Exact focused T2/D1/API/remote command; 24/24 tests passed | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-focused-tests.log` |
| A03 | build transcript | Exact production-mode build; exit 0 with dynamic-route classification warning | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-production-build.log` |
| A04 | compiler transcript | Exact typecheck command; exit 0 | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-typecheck.log` |
| A05 | lint transcript | Exact lint command; exit 0, 0 errors, 2 generated-file warnings | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-lint.log` |
| A06 | runtime JSONL | Independent final-lesson ordering runtime output showing premature completion | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-final-ordering-runtime.jsonl` |
| A07 | runtime JSONL | Independent partial-initialization and full 16-lesson/idempotence output | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-adversarial-runtime.jsonl` |
| A08 | runtime JSONL | Independent lesson audit-failure rollback output using migrated SQLite/D1 adapter | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-audit-rollback-runtime.jsonl` |
| A09 | runtime JSONL | Independent direct repository invalid lifecycle write accepted | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-direct-repository-boundary-runtime.jsonl` |
| A10 | blocker record | Missing authenticated deployment prerequisite; local/demo/fake-server limitation explicitly recorded | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-live-d1-blocker.md` |

## Findings

1. **FAIL — final lesson prematurely completes enrolment.** The independent runtime completed ENR-j-2 lesson orders 7-12; it produced `enrolmentStatus:"completed"`, while the only review remained `due` and `completionReports:0`. Source locations independently inspected: `app/services/edu-track-service.ts:835-851` and `:1023-1027`.
2. **FAIL — partial repair can leave no current lesson.** Removing only ENR-j-2 lesson 7 and calling `startEnrolment` restored 12 rows but produced no current session. Source locations: `app/services/edu-track-service.ts:711-751`; newly created rows mark only order 1 current.
3. **FAIL — direct repository lifecycle boundary accepts invalid state.** `persistLessonMutation` accepted upcoming -> completed and returned lesson revision 2. This is narrower than the HTTP path, which invokes service context validation first. Source locations: `worker/repositories/d1-edutrack-repository.ts:645-668` and `app/services/edu-track-service.ts:1142-1150`.
4. **PASS — integrity and transactional mechanics.** Migrated SQLite, stale revisions, identity/template swaps, completed-history protection, progress persistence, retry idempotence, and lesson audit rollback passed their exercised cases.

## Tested versus untested

Tested: local migrated SQLite/D1-shaped adapter, in-memory domain service, existing Node test suites, production build, typecheck, lint, and the specified lesson adversarial cases.

Untested: authenticated live Cloudflare Access + deployed D1 behavior. No local/demo/fake-server evidence proves live D1 authorization, routing, persistence, or read-back semantics. Browser/demo evidence already present in the caller directory is local synthetic evidence and was not used to upgrade that boundary.
