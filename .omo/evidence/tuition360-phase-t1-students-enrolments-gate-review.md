# Tuition360 Phase T1 Students + Enrolments Gate Review

## Decision

- recommendation: **REJECT / FAIL**
- review mode: read-only final gate
- reviewed worktree: `/Users/javk/projects/tuition360`
- ulw-loop status: no plan (`ULW_LOOP_PLAN_MISSING`), so the fallback evidence path is used

## Original Intent

Deliver the current Tuition360 Phase T1 Students + Enrolments implementation so a user can list, search, and filter students; open a student detail; manage student profiles and guardian relationships without cross-student leakage; choose exactly one primary guardian; create enrolments pinned to an exact curriculum version; retain enrolment history while updating operational fields; expose mutation controls only to users with the corresponding manage permission; reset deterministic demo data; and avoid unrelated product work.

## Desired Outcome

The demo and production-facing implementation should present the same domain behavior. Every visible T1 mutation control should perform its advertised mutation, preserve relationship/history invariants, and be denied or hidden without the required permission. Fresh evidence should make each requested route and interaction independently reproducible.

## Success Criteria

- `T1-STUDENTS-LIST`: Student list, name/ID search, status filter, and curriculum filter are implemented.
- `T1-STUDENT-DETAIL`: Student detail resolves only the requested student and exposes profile/history data.
- `T1-GUARDIAN-ISOLATION`: Guardian reads and mutations are scoped to the requested student association.
- `T1-GUARDIAN-PRIMARY`: Primary guardian controls persist one intended primary association, including promotion during unlink.
- `T1-ENROLMENT-PINNING`: Enrolments pin an exact matching curriculum version and updates do not rewrite that version.
- `T1-ENROLMENT-HISTORY`: Historical enrolments remain available while operational status/dates can be updated.
- `T1-PERMISSIONS`: T1 mutation controls and endpoints require the corresponding manage permission.
- `T1-DEMO-RESET`: Demo reset restores the deterministic seed without browser storage.
- `T1-SCOPE`: No unrelated product scope is shipped in this implementation.

## Blockers

### 1. Production primary-guardian mutation drops half of the required relationship change

- violatedCriterion: `T1-GUARDIAN-PRIMARY`
- observation: Making an already-linked guardian primary changes two links in the local service: the old primary becomes false and the selected guardian becomes true. `RemoteStorageAdapter.flushStudents` uses `find(...)` and emits only the first changed link. With the checked-in seed order, it sends `GRD-j=false` and never sends `GRD-family=true`. The server response then replaces the local students resource, so the advertised primary selection is not persisted. Unlinking a primary guardian has the same multi-link shape (promotion plus removal), while the adapter sends only one detected mutation.
- evidencePointer:
  - `/Users/javk/projects/tuition360/app/services/edu-track-service.ts:982` (`linkGuardian` changes the selected and previous-primary links)
  - `/Users/javk/projects/tuition360/app/services/edu-track-service.ts:990` (`promotePrimaryAfterUnlink` changes a surviving link)
  - `/Users/javk/projects/tuition360/app/data/remote-storage.ts:141` through `:147` (first changed/new/removed link wins; one command only)
  - focused reproduction run during this review: `STU-0001` intended primary `GRD-family`; changed links were `GRD-j=false` then `GRD-family=true`; adapter-selected link was only `GRD-j=false`
  - `/Users/javk/projects/tuition360/tests/t1-domain.test.mjs:42` covers only the in-memory service and does not exercise make-primary, primary promotion, or the production adapter

## User Outcome Review

| Requested outcome | Verdict | Evidence |
| --- | --- | --- |
| Student list/search/filter | PASS with interaction-evidence gap | `StudentsView.tsx:19-33` implements combined name/ID, status, and curriculum filtering; `tests/rendered-html.test.mjs` passes the student-list route. Browser interaction could not be rerun because no in-app browser was available. |
| Student detail | PASS | `Student360View.tsx:40-43` rejects unknown IDs; rendered-route tests passed student detail and mismatched-record cases. |
| Guardian isolation | PASS | `worker/t1-api.ts` scopes guardian reads by `studentId`; service mutation guards reject cross-student unlink/update; domain and repository tests passed. |
| Guardian primary control | **FAIL** | Production command transport loses one of the two required link changes; see blocker 1. |
| Enrolment version pinning/history/update | PASS | `createEnrolment` validates definition/version ownership; `updateEnrolment` never accepts or rewrites `curriculumVersionId`; history renders all student enrolments. Domain and rendered-route tests passed. |
| Permission-gated mutation controls | PASS for T1 controls | Student/guardian controls use `students.manage`; enrolment controls use `enrolments.manage`; Worker routes authorize mutations before parsing bodies. Auth tests passed. Existing non-T1 Student360 actions were not expanded by this phase. |
| Demo reset | PASS | `tests/demo-runtime.test.mjs` passed deterministic reset and no-browser-storage checks; visible reset remains in `AppShell.tsx`. |
| No unrelated product scope | PASS | Changed production/UI/domain work is traceable to student profile, normalized guardian associations, enrolments, permission discovery, persistence, or supporting documentation. No deployment/resource creation/commit occurred. |

## Direct Remove-AI-Slops / Overfit Pass

- Current T1 tests are not excessive, deletion-only, or tests that merely assert a requested removal.
- No tautological prose assertions were found in `tests/t1-domain.test.mjs` or `tests/t1-api.test.mjs`.
- False-confidence finding: `tests/t1-domain.test.mjs` proves service behavior but mirrors only the in-memory seam; it does not cover the production adapter that decomposes aggregate relationship changes into commands. This omission allowed the primary-control failure to remain green.
- `tests/t1-api.test.mjs` contains only three authorization-boundary tests. It does not exercise successful command parsing/persistence, guardian association reads, primary updates, unlink promotion, optimistic conflicts, or enrolment update persistence.
- `worker/t1-api.ts` is 297 nonblank/non-comment LOC and `app/services/edu-track-service.ts` is 931. These create maintenance burden under the programming/remove-ai-slops criteria, but size is a NOTE rather than a blocker because no stated T1 success criterion imposes a module-size limit.
- No `as any`, `@ts-ignore`, `@ts-expect-error`, debug `console.log`, empty catch, or prompt/prose-pin test was found in the reviewed T1 scope.
- The request parsing helpers in `worker/t1-api.ts` are necessary boundary parsing, not needless normalization. The production command extraction in `RemoteStorageAdapter` is necessary but incomplete for multi-row mutations.

## Programming-Skill Review

- TypeScript typecheck passes.
- Lint passes with zero errors and two warnings in generated `worker-configuration.d.ts`.
- Boundary authorization occurs before mutation-body parsing.
- Domain updates preserve pinned enrolment version IDs and enforce status transitions.
- Maintenance note: boundary payloads use manual record parsing rather than a schema parser, and several new interfaces remain mutable rather than readonly. These are not blockers absent a stated criterion failure.
- Correctness blocker: the async production storage adapter translates one local save into at most one student command, although valid service operations can require multiple relationship commands.

## Code Review Report Coverage

- A concurrent T1 gate/code review appeared after the initial evidence scan at `/Users/javk/projects/tuition360/.omo/evidence/tuition360-phase-t1-gate-review.md`. It explicitly includes programming and remove-ai-slops/overfit coverage.
- That report identifies optional HTTP revisions and non-atomic audit persistence as blockers against criteria it inferred from a broader production-boundary brief. Those are valid production-boundary NOTES here, but this gate does not promote them to blockers because the user-supplied criteria for this review do not state optimistic-concurrency or audit-atomicity requirements. They do not displace the directly reproduced guardian-primary failure.
- Fresh T1 manual-QA matrix: **missing**.
- T1 notepad path/artifact: **missing**.
- Existing `.omo/evidence` files reviewed by freshness/name were unrelated historical or owner-admin evidence.
- Report coverage does not replace this gate's direct programming and overfit/slop pass.

## Checks Reproduced

- `npm run typecheck`: PASS.
- `npm run lint`: PASS, zero errors; two generated-file warnings.
- `npm test`: PASS.
  - demo build: PASS.
  - domain/API suite: 53 passed, 0 failed.
  - rendered route suite: 14 passed, 0 failed.
- Focused guardian-primary state reproduction: FAIL for production-adapter command selection as described in blocker 1.
- In-app browser interactive QA: unavailable (`No browser is available`). No alternative browser surface was used.

## Checked Artifact Paths

- `/Users/javk/projects/tuition360/app/components/StudentsView.tsx`
- `/Users/javk/projects/tuition360/app/components/Student360View.tsx`
- `/Users/javk/projects/tuition360/app/components/EnrolmentDetailView.tsx`
- `/Users/javk/projects/tuition360/app/components/T1Management.tsx`
- `/Users/javk/projects/tuition360/app/hooks/edu-track.tsx`
- `/Users/javk/projects/tuition360/app/data/remote-storage.ts`
- `/Users/javk/projects/tuition360/app/data/repository.ts`
- `/Users/javk/projects/tuition360/app/data/seed.ts`
- `/Users/javk/projects/tuition360/app/data/selectors.ts`
- `/Users/javk/projects/tuition360/app/data/storage.ts`
- `/Users/javk/projects/tuition360/app/data/api-contract.ts`
- `/Users/javk/projects/tuition360/app/lib/domain/types.ts`
- `/Users/javk/projects/tuition360/app/services/edu-track-service.ts`
- `/Users/javk/projects/tuition360/worker/t1-api.ts`
- `/Users/javk/projects/tuition360/worker/session-api.ts`
- `/Users/javk/projects/tuition360/worker/index.ts`
- `/Users/javk/projects/tuition360/worker/domain-validation.ts`
- `/Users/javk/projects/tuition360/worker/repositories/d1-edutrack-repository.ts`
- `/Users/javk/projects/tuition360/migrations/0003_student_guardian_metadata.sql`
- `/Users/javk/projects/tuition360/db/schema.ts`
- `/Users/javk/projects/tuition360/tests/t1-domain.test.mjs`
- `/Users/javk/projects/tuition360/tests/t1-api.test.mjs`
- `/Users/javk/projects/tuition360/tests/d1-repository.test.mjs`
- `/Users/javk/projects/tuition360/tests/demo-runtime.test.mjs`
- `/Users/javk/projects/tuition360/tests/rendered-html.test.mjs`
- `/Users/javk/projects/tuition360/README.md`
- `/Users/javk/projects/tuition360/docs/API_PERMISSIONS.md`
- `/Users/javk/projects/tuition360/docs/ARCHITECTURE.md`
- `/Users/javk/projects/tuition360/docs/DEPLOYMENT.md`
- `/Users/javk/projects/tuition360/docs/DOMAIN_INVARIANTS.md`
- `/Users/javk/projects/tuition360/docs/PORTFOLIO_MODE.md`
- `/Users/javk/projects/tuition360/.omo/evidence/tuition360-phase-t1-gate-review.md`

## Exact Evidence Gaps

- No original Phase T1 brief/goal artifact beyond the user-supplied review criteria.
- No executor evidence bundle for T1.
- No fresh T1 manual-QA matrix, screenshots, or interaction log.
- No T1 notepad path or artifact.
- No browser-level reproduction of search, status filter, curriculum filter, form submission, permission-hidden controls, or reset in this gate because the in-app browser was unavailable.
- No authenticated production/D1 happy-path command test. Existing T1 API tests cover only unauthenticated and cross-origin rejection.

## Release Condition

Fix the production student-command transport so a primary change and primary unlink persist the complete relationship transition atomically (or through a command whose server-side operation owns the full transition), then add a production-adapter regression that fails under the current first-match behavior. Re-run the full gates and fresh interactive demo QA.
