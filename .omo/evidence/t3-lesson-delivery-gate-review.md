# Phase T3 Lesson Delivery — final gate review

- recommendation: **REJECT**
- gate: **FAIL**
- review mode: independent read-only inspection of the current checkout; no implementation, test, migration, or existing evidence artifact was changed
- reviewed at: 2026-09-04 (Asia/Singapore)

## Original intent

Ship Phase T3 Lesson Delivery without violating the production journey or historical integrity: Screening -> Enrolment -> Lesson Delivery -> Take-home -> Progress Tracking -> Curriculum Review/Report -> completion. Lesson delivery may advance lesson state, but final curriculum review/report remains the terminal completion authority. Model, persistence, history, state-machine, and initialization rules must preserve pinned enrolment/template identity and immutable completed history.

## Desired outcome

Completing the final LessonSession leaves the enrolment eligible for its final review/report rather than terminally completed. Completion occurs once, after the final review/report is successfully produced. New or resumed enrolments have a coherent, deterministic lesson/review schedule and exactly one valid current lesson while delivery is open.

## User outcome review

The candidate does not deliver that outcome. `completeLesson` terminally completes the enrolment when all lesson sessions are complete, but the pre-existing `completeReview` path also terminally completes it for a final review. A direct runtime reproduction completed lesson 12 for `ENR-j-2`; the resulting enrolment was `completed` with a completion timestamp while it had no final-review row and no curriculum-completion report. The full test suite still passed, demonstrating a coverage gap rather than disproving the defect.

## Findings

### CRITICAL

1. **Final lesson completion prematurely completes the enrolment and bypasses final review/report.**
   - violatedCriterion: `T3-COMP-01` — journey ordering requires Curriculum Review/Report before enrolment completion, with final review as completion owner.
   - evidencePointer: `/Users/javk/projects/tuition360/app/services/edu-track-service.ts:835-851` computes all lessons complete and writes enrolment `status: "completed"` plus `completedAt`; `/Users/javk/projects/tuition360/app/services/edu-track-service.ts:1023-1027` independently performs the same terminal write on `final_review` completion.
   - reproduced evidence: a read-only Node invocation against `buildSeedDatabase()` made lessons 1–11 completed and lesson 12 current, then called `completeLesson`. Result: `ENR-j-2.status === "completed"`, `REV-j-e2-mid` remained due, no final-review row existed, and zero `curriculum_completion` reports existed.
   - impact: downstream UI/state can present a curriculum as complete before required assessment and report publication; later final review has duplicate terminal ownership and can overwrite completion time.

### HIGH

1. **Initialization does not create required review milestones, so accepted enrolments cannot reliably reach the specified terminal flow.**
   - violatedCriterion: `T3-INIT-01` — initialization must establish a complete Lesson Delivery -> Progress Tracking -> Curriculum Review/Report lifecycle.
   - evidencePointer: `/Users/javk/projects/tuition360/app/services/edu-track-service.ts:704-783` materializes lesson sessions only and never creates mid/final reviews; the only review operations require an existing review ID at `/Users/javk/projects/tuition360/app/services/edu-track-service.ts:928-975`. Seed data confirms the active `ENR-j-2` has only a mid-review row and no final review at `/Users/javk/projects/tuition360/app/data/seed.ts:302-307`.
   - impact: there is no general domain path from a newly started enrolment to a final review/report, even apart from the premature completion defect.

2. **Lifecycle validation permits contradictory terminal states.**
   - violatedCriterion: `T3-STATE-01` — model/state-machine invariants must make completion consistent with lesson and final-review history.
   - evidencePointer: `/Users/javk/projects/tuition360/worker/domain-validation.ts:64-76` requires only a non-null `completedAt` for completed enrolments; `/Users/javk/projects/tuition360/worker/domain-validation.ts:105-123` permits `in_progress -> completed` without proving final review/report completion; `/Users/javk/projects/tuition360/worker/domain-validation.ts:160-186` validates lesson/review references but does not couple enrolment completion to a completed final review and completion report. Migration `/Users/javk/projects/tuition360/migrations/0006_t2_6_lesson_foundation.sql:96-146` similarly constrains row-local statuses/references but not terminal lifecycle ownership.
   - impact: production persistence accepts the prematurely completed state instead of rejecting it.

### MEDIUM

1. **Lesson initialization can create zero or multiple current sessions when repairing partial existing data.**
   - violatedCriterion: `T3-INIT-02` — initialization/resume must leave one coherent current lesson for an in-progress enrolment.
   - evidencePointer: `/Users/javk/projects/tuition360/app/services/edu-track-service.ts:711-720` retries whenever any template order is missing, but `/Users/javk/projects/tuition360/app/services/edu-track-service.ts:731-751` marks a newly added session current only when its template order is 1 and does not account for an already-current session. `/Users/javk/projects/tuition360/worker/domain-validation.ts:160-170` has no exactly-one-current or contiguous-progression invariant.
   - impact: a partial import/repair missing lesson 1 can gain a second current lesson; a partial set missing only a later lesson can remain with no current lesson.

2. **Tests provide false confidence on the terminal boundary.**
   - violatedCriterion: `T3-TEST-01` — tests must cover the production-integrity completion boundary and distinguish final lesson from final review completion.
   - evidencePointer: `/Users/javk/projects/tuition360/tests/domain.test.mjs:65-87` tests only lesson 7 of 12; `/Users/javk/projects/tuition360/tests/domain.test.mjs:205-229` tests idempotency on the same non-final lesson. No test found exercises final lesson completion followed by final review/report ownership. `npm test` passed 97 domain/integration tests and 15 rendered tests despite the reproduced invalid terminal state.
   - anti-slop/overfit assessment: no deletion-only/removal-verification/prose-pin tests were found in the T3 diff. The narrow non-final fixtures mirror the happy implementation path and omit the exact boundary named by the specification, creating false confidence. Remote tests also poll with zero-delay loops (`/Users/javk/projects/tuition360/tests/t2-remote-storage.test.mjs:209-210`), a nondeterministic pattern, but that is a NOTE because it does not itself violate the production-integrity outcome.

### LOW

None tied to a stated gate criterion.

## Explicit answers to nine audit questions

1. **Does final LessonSession completion prematurely set enrolment completed?** Yes. `completeLesson` does so when completed count equals total (`edu-track-service.ts:835-851`).
2. **Does final review also own completion?** Yes. `completeReview` sets the enrolment completed for `final_review` (`edu-track-service.ts:1023-1027`).
3. **Is there a single completion authority?** No. Lesson completion and final review both write terminal enrolment state.
4. **Can the intended journey reach review/report before completion?** Not reliably. Final lesson bypasses it, and enrolment start does not create final-review milestones.
5. **Do model/schema invariants reject premature completion?** No. They check status shape and references, not proof of completed final review/report.
6. **Is completed lesson history protected?** Partially yes. Session identity/snapshot fields cannot change and rows cannot be removed (`domain-validation.ts:228-237`); completed-session progress edits are rejected (`edu-track-service.ts:897-903`). This does not cure terminal ownership.
7. **Are lesson/template/enrolment references pinned and cross-enrolment swaps rejected?** Yes for the inspected T3 path (`domain-validation.ts:160-169,228-237` and repository validation); this aspect passes.
8. **Is initialization/resume invariant-safe and idempotent?** Only for the fully initialized happy path. Missing-session repair can produce zero/multiple current lessons, and reviews are not initialized.
9. **Do current tests prove production integrity at the final boundary?** No. All local tests pass, but none exercises the final-lesson/final-review sequencing; the independent runtime reproduction demonstrates the failure.

## T3 defects versus pre-existing debt

- T3 blocker: final-lesson completion added/retained as a terminal enrolment write in the T3 delivery flow, directly violating the requested ordering.
- T3 blocker: T3 initialization exposes no complete review schedule and does not enforce a unique current session on repair.
- Pre-existing behavior now in conflict: `completeReview(final_review)` already writes enrolment completion. That behavior is not itself the defect; it is evidence that final review was the existing completion owner and that T3 introduced dual ownership.
- NOTE only: existing broad mutable interfaces, oversized service/repository modules, legacy naming of T3 tests as `t2-*`, and accessibility findings in manual evidence are maintenance/UI debt unless separately named as T3 success criteria.

## Programming and remove-ai-slops direct pass

- Production additions reuse existing service, validation, typed command, optimistic revision, and atomic audit seams; no unnecessary parser/extraction/normalization was required solely for the diff.
- The progress boundary parser is justified, but types remain broadly mutable and IDs unbranded as pre-existing conventions; these are notes, not gate blockers.
- No useless deletion tests, requested-removal tests, tautological expected-output derivation, or prose assertions were found.
- The material false-confidence issue is missing final-boundary coverage while tests exercise only non-final completion.
- The existing code-review report includes both skill perspectives and mentions polling/UI coverage, but it incorrectly recommends approval because it does not inspect or reproduce final-lesson versus final-review completion ownership.

## Checked artifacts

- `/Users/javk/projects/tuition360/app/services/edu-track-service.ts`
- `/Users/javk/projects/tuition360/app/lib/domain/types.ts`
- `/Users/javk/projects/tuition360/app/data/seed.ts`
- `/Users/javk/projects/tuition360/app/data/remote-storage.ts`
- `/Users/javk/projects/tuition360/worker/lesson-api.ts`
- `/Users/javk/projects/tuition360/worker/domain-validation.ts`
- `/Users/javk/projects/tuition360/worker/repositories/d1-edutrack-repository.ts`
- `/Users/javk/projects/tuition360/migrations/0006_t2_6_lesson_foundation.sql`
- `/Users/javk/projects/tuition360/tests/domain.test.mjs`
- `/Users/javk/projects/tuition360/tests/t2-domain.test.mjs`
- `/Users/javk/projects/tuition360/tests/t2-api.test.mjs`
- `/Users/javk/projects/tuition360/tests/t2-integrity-sqlite.test.mjs`
- `/Users/javk/projects/tuition360/tests/t2-remote-storage.test.mjs`
- `/Users/javk/projects/tuition360/tests/rendered-html.test.mjs`
- `/Users/javk/projects/tuition360/docs/DOMAIN_INVARIANTS.md`
- `/Users/javk/projects/tuition360/docs/ARCHITECTURE.md`
- `/Users/javk/projects/tuition360/.omo/evidence/t3-lesson-delivery-code-review.md` (treated as untrusted and independently checked)
- `/Users/javk/projects/tuition360/.omo/evidence/t3-manual-qa/` (consulted for scope/limitations, not used to infer domain correctness)

## Verification and exact evidence gaps

- `npm test`: PASS — demo build, 97 domain/integration tests, 15 rendered tests.
- Independent read-only runtime reproduction: FAILS required journey ordering as described above.
- No supplied authoritative artifact enumerated the nine questions verbatim; answers above map the nine evidence areas expressly requested in the audit prompt.
- No ulw-loop plan exists (`ULW_LOOP_PLAN_MISSING`), so the required fallback report path was used.
- No authenticated deployed D1/browser execution was performed. This is not needed to prove the deterministic domain defect, but deployed behavior remains unverified.

## Blockers

1. `T3-COMP-01` — remove terminal enrolment completion from final lesson delivery; leave completion to successful final review/report publication. Evidence: `app/services/edu-track-service.ts:835-851,1023-1027`.
2. `T3-INIT-01` — create/preserve the required final-review milestone so every started enrolment can reach review/report. Evidence: `app/services/edu-track-service.ts:704-783,928-975`; `app/data/seed.ts:302-307`.
3. `T3-STATE-01` — enforce that a completed enrolment has the required completed final review/report and reject contradictory persisted state. Evidence: `worker/domain-validation.ts:64-76,105-123,160-186`.
4. `T3-INIT-02` — make partial initialization/resume establish exactly one valid current lesson. Evidence: `app/services/edu-track-service.ts:711-751`.
5. `T3-TEST-01` — add a regression scenario covering final lesson -> final review/report -> enrolment completion and proving the enrolment remains in progress after the last lesson. Evidence: `tests/domain.test.mjs:65-87,205-229`.
