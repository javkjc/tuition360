# Phase T3 Lesson Delivery — manual QA matrix

Audit date: 2026-09-04 (Asia/Singapore)
Checkout: `/Users/javk/projects/tuition360`
Mode: read-only. No product files, tests, migrations, or implementation files were changed. The fallback attempt directory was selected because `omo ulw-loop status --json` returned `ULW_LOOP_PLAN_MISSING`.

## surfaceEvidence

| scenario id | criterion reference | surface | exact invocation | verdict | artifactRefs |
|---|---|---|---|---|---|
| T3-S01 | Migrated SQLite integrity suite / 19 tests | Node + in-memory SQLite | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --test tests/t2-integrity-sqlite.test.mjs` | PASS, 19/19 | A01 |
| T3-S02 | T2 lesson domain/API/remote regression | Node test runner | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --test tests/t2-domain.test.mjs tests/t2-api.test.mjs tests/t2-remote-storage.test.mjs tests/d1-repository.test.mjs` | PASS, 24/24 | A02 |
| T3-S03 | Configured full test suite | Node test runner + demo build + rendered HTML | `rtk npm test` | PASS, 97 + 15 | A11 |
| T3-S04 | Production build | Vinext production build | `rtk npm run build` | PASS, exit 0 | A03 |
| T3-S05 | Type correctness | TypeScript compiler | `rtk npm run typecheck` | PASS, exit 0 | A04 |
| T3-S06 | Lint | ESLint | `rtk npm run lint` | PASS, 0 errors, 2 warnings | A05 |
| T3-S07 | Final review/report owns terminal completion | In-memory domain runtime; ENR-j-2 orders 7–12 | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --input-type=module - <<'NODE' ... NODE` | FAIL | A06 |
| T3-S08 | Partial initialization resumes with one current lesson | In-memory domain runtime; remove ENR-j-2-LES-07 then start | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --input-type=module - <<'NODE' ... NODE` | FAIL | A07 |
| T3-S09 | Full final completion mechanics/idempotence | In-memory domain runtime; ENR-k-2 all 16 then repeat final | Same external driver as T3-S08 | PASS for 16/16 mechanics and repeat no-op; overall ordering still fails | A07 |
| T3-S10 | Lesson audit atomicity | Migrated SQLite via D1 repository; missing audit table | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --input-type=module - <<'NODE' ... NODE` | PASS | A08 |
| T3-S11 | Persistence lifecycle boundary | Migrated SQLite via D1 repository; upcoming -> completed | `rtk node --experimental-transform-types --loader ./tests/typescript-module-loader.mjs --input-type=module - <<'NODE' ... NODE` | FAIL | A09 |
| T3-S12 | Authenticated deployed D1 | Cloudflare Access + deployed Worker/D1 | Not run: no authorized endpoint/session/target; no remote/deployment action attempted | FAIL / blocker | A10 |

## adversarialCases

| scenario id | criterion reference | adversarial class | expected behavior | verdict | artifactRefs |
|---|---|---|---|---|---|
| T3-A01 | T3-INIT-RETRY | Repeated start | Fully initialized enrolment is a no-op with no duplicate rows/activity/audit/revision | PASS | A01 |
| T3-A02 | T3-INIT-02 | Partial initialization/current row missing | Repair rows and leave exactly one valid current lesson | FAIL: 12 rows restored, `currentOrders=[]` | A07 |
| T3-A03 | T3-HISTORY-01 | Completed-history preservation | Completed rows and planned snapshots remain unchanged | PASS | A01, A02 |
| T3-A04 | T3-CAS-01 | Stale revisions | Reject stale revisions without mutation | PASS | A01 |
| T3-A05 | T3-SCOPE-01 | Cross-enrolment swap | Reject changed enrolment identity | PASS | A01 |
| T3-A06 | T3-SCOPE-02 | Cross-student swap | Reject changed student identity | PASS | A01 |
| T3-A07 | T3-SCOPE-03 | Cross-template/curriculum swap | Reject foreign curriculum or wrong-order template | PASS | A01, A02 |
| T3-A08 | T3-IDEMP-01 | Repeated complete | No duplicate activity, reopened lesson, or corrupt progress | PASS for service mechanics; final ordering fails | A01, A07 |
| T3-A09 | T3-AUDIT-01 | Audit rollback | Audit failure atomically rolls back rows, activities, enrolment, and revisions | PASS | A08 |
| T3-A10 | T3-COMP-01 | Final lesson | Leave enrolment for final review/report; only final review/report completes it | FAIL: lesson 12 set `completed`, review stayed `due`, reports=0 | A06 |
| T3-A11 | T3-PROGRESS-01 | Progress save | Update open current lesson, record activity, preserve status, remain readable | PASS | A01, A02 |
| T3-A12 | T3-STATE-01 | Direct repository lifecycle bypass | Reject upcoming -> completed and contradictory lesson state | FAIL: returned revision 2 and stored `completed` | A09 |
| T3-A13 | Live deployment criterion | Authenticated live D1 | Run real Access identity against named non-production deployment and read back | FAIL / untested blocker | A10 |

## artifactRefs

| id | kind | description | path |
|---|---|---|---|
| A01 | test transcript | Exact migrated-SQLite command; 19/19 pass, including retry/history/scope/rollback cases | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-migrated-sqlite.log` |
| A02 | test transcript | Exact focused T2/D1/API/remote command; 24/24 pass | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-focused-tests.log` |
| A03 | build transcript | Production build exit 0; dynamic-route classification warning recorded | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-production-build.log` |
| A04 | compiler transcript | Typecheck exit 0 | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-typecheck.log` |
| A05 | lint transcript | Lint exit 0, no errors, 2 generated-file warnings | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-lint.log` |
| A06 | runtime JSONL | Final lesson independently produces premature terminal completion | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-final-ordering-runtime.jsonl` |
| A07 | runtime JSONL | Partial-current-row repair and full 16-lesson/idempotence output | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-adversarial-runtime.jsonl` |
| A08 | runtime JSONL | Lesson audit-failure rollback through migrated SQLite/D1 adapter | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-audit-rollback-runtime.jsonl` |
| A09 | runtime JSONL | Direct repository accepts invalid lifecycle write | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-direct-repository-boundary-runtime.jsonl` |
| A10 | blocker record | No authenticated live D1 prerequisite; local/demo/fake-server limitation | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-live-d1-blocker.md` |
| A11 | test transcript | Exact configured `npm test` command; demo build, 97 non-rendered, and 15 rendered tests all passed | `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/t3-full-npm-test.log` |

## Findings

1. **FAIL — final lesson prematurely completes enrolment.** Independent runtime output for ENR-j-2 orders 7–12: `enrolmentStatus:"completed"`, review `REV-j-e2-mid` still `due`, and `completionReports:0`. Source: `app/services/edu-track-service.ts:835-851,1023-1027`.
2. **FAIL — partial repair can leave no current lesson.** Removing only ENR-j-2 lesson 7 and restarting restores 12 rows but zero current rows. Source: `app/services/edu-track-service.ts:711-751`.
3. **FAIL — direct repository accepts invalid lifecycle state.** `persistLessonMutation()` accepted upcoming -> completed and returned lesson revision 2. This is narrower than HTTP: inspected handlers invoke service context validation first. Source: `worker/repositories/d1-edutrack-repository.ts:645-668`; service guard: `app/services/edu-track-service.ts:1142-1150`.
4. **PASS — exercised integrity mechanics.** Repeated start, completed-history protection, stale revisions, cross-enrolment/student/template swaps, progress read-back, complete idempotence mechanics, and lesson audit rollback passed their exercised cases.

## Tested versus untested

Tested: local migrated SQLite/D1-shaped adapter, in-memory domain service, existing Node tests, production build, typecheck, lint, and the requested adversarial cases.

Untested: authenticated live Cloudflare Access + deployed D1. Local SQLite, demo seed, in-memory service, and fake-server/remote-storage evidence do not prove live D1 authorization, routing, persistence, or read-back behavior. No deployment or remote command was attempted.
