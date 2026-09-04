# Tuition360 Phase T4 Final Gate Review

- recommendation: **REJECT**
- reviewed revision: current dirty worktree at `fa28ac9bda7c7af964877aa41c11a1a8b48a6dec`
- review mode: read-only; no source edits, deployment, migration application, or commit

## Original intent

Ship Phase T4 Take-home Support as a responsive, accessible teacher workflow integrated with lessons, Student360, and enrolment history, including empty, active, and completed states. The prior mobile horizontal-overflow rejection must be resolved on the current worktree.

## Desired outcome

At 375, 390, 768, 1280, 1366x768, and 1440 widths, teachers can read and operate the Take-home list without clipping; reach Take-home context from the lesson, Student360, and enrolment surfaces; distinguish empty and completed states; and operate controls with accessible semantics and touch targets.

## User outcome review

The previous horizontal-overflow blocker is resolved. Fresh CDP measurements on `/assignments` returned `scrollWidth === clientWidth` and zero out-of-viewport elements at every requested viewport. At 375px the filter bounds were 5-125, 127-248, and 250-370; at 390px they were 5-130, 132-258, and 260-385. The current CSS fix stacks `.list-toolbar`, gives `.filter-group` and its buttons zero minimum width/flexible sizing, and permits header/empty copy to wrap.

The route and integration contract is present: `/assignments` and `/assignments/:assignmentId` build; lesson, Student360, and enrolment pages render their respective Take-home panels; explicit empty and unknown-detail states render; active/completed filtering and completed lifecycle behavior are covered by the current test suite.

The surface is not yet accessible enough to pass. The mobile filter buttons render at 34px high because `.filter-group button` sets `min-height: 34px`, and the mobile override changes width/padding but not height. This misses the established 44px touch-target requirement for interactive controls.

## Blockers

1. `T4-A11Y-TOUCH`
   - violatedCriterion: The requested accessibility verification and established 44px touch-target requirement.
   - observation: At 375x812 and 390x844, All, Active, and Completed filter buttons each measure 34px high.
   - evidencePointer: `app/globals.css:680`, `app/globals.css:899`; fresh CDP evidence recorded in this review; screenshots under `.omo/evidence/t4-final-gate/screenshots/`.
   - required outcome: Provide at least a 44px interactive target for each mobile filter and recapture/re-measure the list at 375px and 390px without reintroducing overflow.

## Verified evidence

- `npm test`: PASS, 127 application tests and 17 rendered-HTML tests.
- `npm run typecheck`: PASS.
- `npm run lint`: PASS with 0 errors and 2 generated-file warnings.
- `npm run build`: PASS; Take-home list/detail and all lesson/student/enrolment routes emitted.
- `git diff --check`: PASS.
- Responsive `/assignments` CDP checks: PASS for horizontal containment at 375x812, 390x844, 768x900, 1280x900, 1366x768, and 1440x900.
- Source/rendered checks: lesson integration, Student360, enrolment history, empty list, unknown assignment, active/completed filtering, completion idempotence, and storage acknowledgement paths present and covered.

## Programming and remove-ai-slops review

Direct diff/test pass found no deletion-only tests, tests that merely assert removal, tautological output-derived expectations, prompt/prose pins, or unnecessary T4 parsing/normalization. The T4 tests cover separate domain, Worker/API, remote-storage, demo, SQLite, and rendered-route seams. No new untyped escape hatch was found. Large pre-existing service/repository modules and dense JSX are maintenance notes but are not blockers for the stated gate criteria.

The existing `.omo/evidence/T4-code-review.md` explicitly includes programming and remove-ai-slops coverage. Its original production completion-retry blocker is stale: the current suite includes and passes `authenticated production completion retry is idempotent across stale revisions`.

## Checked artifact paths

- `app/assignments/page.tsx`
- `app/assignments/[assignmentId]/page.tsx`
- `app/components/AssignmentsView.tsx`
- `app/components/AssignmentDetailView.tsx`
- `app/components/TakeHomeSupport.tsx`
- `app/components/LessonView.tsx`
- `app/components/Student360View.tsx`
- `app/components/EnrolmentDetailView.tsx`
- `app/globals.css`
- `worker/assignment-api.ts`
- `tests/t4-*.test.mjs`
- `tests/rendered-html.test.mjs`
- `.omo/evidence/T4-code-review.md`
- `.omo/evidence/tuition360-t4-take-home-visual-interaction-gate-review.md`
- `.omo/evidence/t4-final-gate/screenshots/`

## Exact evidence gaps / NEEDS REVIEW

- The local QA harness injects React Grab before hydration, producing a hydration overlay in screenshots even with Chrome extensions disabled. Console evidence identifies the injected `data-react-grab` overlay as the mismatch. DOM geometry and text were measured after client regeneration, but clean visual screenshots require a browser session without that harness injection.
- No authenticated deployed Cloudflare Access/D1 browser mutation was performed. Local demo, SQLite, and Worker tests do not constitute live deployment proof.
- No physical-device screen-reader or keyboard-only session was run; semantics were inspected from source/tests and browser DOM.

