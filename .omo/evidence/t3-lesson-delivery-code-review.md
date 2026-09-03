# T3 Lesson Delivery — independent code-quality and domain-integrity review

## Verdict

- `codeQualityStatus`: **BLOCK**
- `recommendation`: **REQUEST_CHANGES**
- Review basis: current uncommitted T3 implementation and executable local checks. Existing review/evidence was treated as untrusted.

The command route has the intended flow: authenticated permission check -> enrolment-scoped snapshot -> domain service -> revision-guarded D1 batch with application audit. The schema has suitable enrolment/order uniqueness and lookup indexes. However, the declared test command fails in this checkout, so its claimed green result is not reproducible. The public repository write boundary is also weaker than the production route for lesson lifecycle transitions.

## Findings

### CRITICAL

None.

### HIGH

1. **The declared test command is red; the prior success claim is not reproducible.** `npm test` builds demo output, then runs 97 non-rendered tests successfully, but 9 of 15 rendered-route tests fail with `ERR_MODULE_NOT_FOUND` for `dist/server/index.js` (for example, `tests/rendered-html.test.mjs:5-7`, exercised from `:93`). The build creates `dist/server/ssr/index.js`, not the imported file. This is present in `HEAD` too, so root cause was not attributed to T3; nevertheless it blocks approval of a change whose verification reports `npm test` as passed. Resolve the test-command/output mismatch, or establish and disclose a verified pre-T3 baseline before claiming green tests.

### MEDIUM

1. **The repository boundary is weaker than the production route for lifecycle integrity.** `D1EduTrackRepository.persistLessonMutation` protects enrolment/student/template identity, planned snapshots, and completed-record immutability (`worker/repositories/d1-edutrack-repository.ts:645-668`), but does not require an `in_progress` enrolment, a `current` source lesson, allowed `upcoming -> current -> completed` transitions, exactly one current lesson, or `conductedAt` consistency. Its payload parser only checks primitive shape and status membership (`:394-408`). A direct caller can move an upcoming lesson to completed (with a timestamp), revert a current lesson to upcoming, or create multiple current lessons while preserving checked identity fields. The route is stronger: it runs the service (`worker/lesson-api.ts:268-301`), whose context guard requires an in-progress enrolment and current lesson (`app/services/edu-track-service.ts:1138-1149`).

   **Reachability:** not reachable through a production HTTP route found here. All production callers of `persistLessonMutation` are the three lesson command handlers (`worker/lesson-api.ts:163-169`, `:231-237`, `:293-299`); generic resource `PUT` is retired (`worker/resource-api.ts:74-79`) and generic lesson `PUT` is retired (`worker/lesson-api.ts:319`). It remains a public repository/API boundary callable by tests and future Worker code, so it should enforce the state machine or be restricted to a validated command seam.

2. **New tests do not execute a successful authenticated Worker PATCH against real D1, nor adversarial PATCH parsing.** `tests/t2-api.test.mjs:45-57` verifies only unauthenticated requests. The SQLite test invokes `persistLessonMutation` directly (`tests/t2-integrity-sqlite.test.mjs:329-365`), and the remote-storage test replaces the server with a local service/fetch mock (`tests/t2-remote-storage.test.mjs:174-195`). The actual parsing at `worker/lesson-api.ts:63-71,341-350`, command ownership, CAS conflict response, and audit batching are therefore not exercised together. This is a regression risk for malformed payloads and the new production write route.

### LOW

1. `LessonSession` and other T3 domain interfaces use mutable fields/arrays (`app/lib/domain/types.ts:173-181,264-270`). This predates the patch and matches the application model, so it is a watch item rather than a requested T3 change. New code did not introduce an untyped escape hatch.

## Verified strengths

- Service writes clone activities, preserve omitted result summary, reject completed history, and verify enrolment/template ownership (`app/services/edu-track-service.ts:894-925`, `:1138-1149`).
- Route parsing rejects malformed records/revisions and CAS conflicts (`worker/lesson-api.ts:35-45,63-71,341-350`).
- D1 batches revisions, entities, and audit atomically (`worker/repositories/d1-edutrack-repository.ts:693-707`); existing SQLite coverage checks audit-failure rollback (`tests/t2-integrity-sqlite.test.mjs:230-233`).
- Migration adds foreign keys, uniqueness, and key lookup indexes (`migrations/0006_t2_6_lesson_foundation.sql:96-121,196-207`).
- Transition validation protects template/session references and final-state timestamps (`worker/domain-validation.ts:160-170,228-238`).

## Checks run independently

- `git diff --check`: pass.
- `npm run typecheck`: pass.
- `npm run lint`: pass with two generated-file warnings in `worker-configuration.d.ts`; no errors.
- `npm test`: fail as described in HIGH-1 (97 non-rendered tests passed; 9 rendered-route tests failed).
- Source search found no production caller of `persistLessonMutation` beyond `worker/lesson-api.ts`; generic resource mutation is retired.

## Required skill-perspective check

Ran before judging maintainability and test relevance: `omo:programming` (including TypeScript reference) and `omo:remove-ai-slops`.

- **programming:** no new `any`, non-null assertion, prompt/prose test, or untyped escape hatch. The handwritten parser is at a real HTTP trust boundary, so it is not needless parsing. Missing real command-route adversarial coverage is MEDIUM-2.
- **remove-ai-slops:** no deletion-only test, requested-removal test, tautology, implementation-constant mirror, or needless production extraction/normalization was found. The mocked remote test cannot substitute for a real route/D1 test (MEDIUM-2). No separate slop violation was found.

## Blockers before approval

1. Make `npm test` reproducibly green, or provide a clean independently reproducible baseline proving its rendered-test failure predates this change and amend the success claim.
2. Close the repository lifecycle gap (or restrict the method to the validated command path) and add boundary-level regression coverage.
3. Add a successful authenticated PATCH test using the Worker handler with real D1 semantics, including malformed payload and stale-revision cases.

---

## Addendum — historical/data-flow and UI/demo-parity audit

This independent pass reviewed the requested T3 surfaces and re-ran `git diff --check`, `npm test`, `npm run typecheck`, and `npm run lint`. In this run `npm test` passed (97 domain/integration and 15 rendered-HTML tests); typecheck passed; lint had only the two generated-file warnings. The conflicting test result above means the artifact cannot support an unqualified green claim without recording the exact checkout/output used.

### HIGH

1. **Production save/complete can display a false success.** `RemoteStorageAdapter.save()` commits the optimistic snapshot and returns before its queued command settles; failures are retained only in private `lastError` (`app/data/remote-storage.ts:168-197`). LessonView interprets the synchronous service mutation as success (`app/components/LessonView.tsx:56-74`) and immediately displays saved/completed state (`app/components/LessonView.tsx:135-142,200`). A production 401, conflict, validation failure, or network failure can therefore show “Progress saved”/“Lesson completed” without a failure or retry route. The mock-adapter test polls internal queue state (`tests/t2-remote-storage.test.mjs:244-267`) but no UI contract receives it.

   Classification: **T3 regression / demo-production parity failure**. The queue predates T3, but this delivery UI adds success affordances without acknowledgement.

2. **Production lesson deep links have no hydration readiness state.** Production is initialized from `emptyDatabase()` (`app/hooks/edu-track.tsx:34-44`) and hydration begins only after paint without pending/error state (`:57-62`). The lesson route immediately returns “Lesson not found” for the empty snapshot (`app/components/LessonView.tsx:18-20`). No hydration overlay exists. The supplied `prod-browser-errors.log` records unauthenticated resource failures, so the local interaction artifacts are not authenticated production proof.

   Classification: **pre-existing runtime debt that remains a T3 release blocker**, not a T3-originated diff regression.

### MEDIUM

1. **Shared-shell accessibility remains failing on T3 routes.** Global and contextual breadcrumbs both use `aria-label="Breadcrumb"` (`app/components/AppShell.tsx:218-230,292-315`; used by LessonView at `:155-164`). Axe artifacts report duplicate landmarks and serious contrast failures at 375px: `.omo/evidence/t3-manual-qa/a11y-lesson-current-375.a11y.json` and `lesson-completed-375.a11y.json`.

   Classification: **pre-existing shared-shell debt surfaced by T3**; not a request for visual redesign.

2. **Polling tests are brittle.** `tests/t2-remote-storage.test.mjs:180-181,209,265` loops through zero-delay timers instead of awaiting an observable completion contract. This is a `programming` and `remove-ai-slops` test-quality violation.

3. **Client behavior is not repeatably locked.** Rendered tests cover route ownership and `/lessons` rendering (`tests/rendered-html.test.mjs:77-83,160-166`), not completed-control disablement, remote error/success state, permission transition, or hydration state.

### LOW / verified classifications

- Historical title and planned activities snapshot at delivery start (`app/services/edu-track-service.ts:736-754`). Templates and curriculum versions are immutable (`worker/domain-validation.ts:218-236`), so using the enrolled template for overview/objectives (`app/components/LessonView.tsx:22-31,44-49`) does not permit ordinary template-mutation drift. The mutation rejection is tested at `tests/t2-domain.test.mjs:150-160`.
- Completed lessons are read-only and progress writes reject them (`app/components/LessonView.tsx:131-200`; `app/services/edu-track-service.ts:894-925`). Enrolment operational details remain reachable; completed status cannot transition out, while dates may be edited (`app/components/EnrolmentDetailView.tsx:95-97`; `app/services/edu-track-service.ts:268-287,1105-1112`).
- Wrong-student links are rejected by the triple-ID UI check (`app/components/LessonView.tsx:18-20`) and D1 alignment checks (`worker/repositories/d1-edutrack-repository.ts:645-655`). Progress is consistently derived from completed sessions (`app/data/selectors.ts:72-84`).
- Review escalation is **deferred work**, not shown as a T3 regression: lesson completion does not set a review due (`app/services/edu-track-service.ts:793-892`; review flow starts at `:927`), while seed data independently has a due review (`app/data/seed.ts:302-307`). Dormant take-home data compatibility remains in domain/Worker/remote paths, while T3 sends `issueTakeHome: false` (`app/components/LessonView.tsx:139`).
- The manual QA report is stale on its permission-source claim (`.omo/evidence/t3-manual-qa/t3-lesson-delivery-manual-qa.md:27` vs `app/components/Student360View.tsx:128,410-449`). It includes artifact paths and marks NEEDS_REVIEW, so it is not misleading success output, but needs refresh before acceptance.

### Required skill-perspective check

Ran before maintainability/test-relevance judgment: `omo:programming` and `omo:remove-ai-slops` (including the TypeScript criteria). The diff violates the programming perspective through fire-and-forget success and no observable hydration boundary; it violates both perspectives through polling and inadequate behavioral tests. No untyped escape hatch, prompt/prose test, deletion-only/removal-verification test, tautology, implementation-constant mirror, or needless production parsing/normalization was found; Worker parsing is justified at the HTTP boundary.

### Addendum blockers

1. Make save/complete success contingent on typed remote acknowledgement, with recoverable UI failure.
2. Add a hydration pending/error state that suppresses deep-link not-found before remote loading settles, and verify it under controlled production-adapter/authenticated conditions.
3. Replace polling with deterministic completion and add client/adapter coverage for those states.
