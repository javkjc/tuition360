# Tuition360 T4 Take-home Support — Gate Review

- recommendation: **REJECT**
- review mode: read-only source/build/demo inspection; no deployment, commit, migration, or product-code change
- originalIntent: Deliver T4 take-home support as an integrated Tuition360 workspace flow while preserving existing design, route conventions, lifecycle boundaries, and truthful persistence acknowledgement/error behavior.
- desiredOutcome: Teachers can find take-home work from workspace, lesson, student, and enrolment contexts; empty states are clear; create/edit/complete feedback is accessible and storage-authoritative; the surface remains usable at supported desktop and mobile widths.

## Blockers

1. **T4-VIS-RESPONSIVE — Mobile take-home list is horizontally clipped.**
   - violatedCriterion: `accessibility basics / existing visual system` and the requested user-visible route integration at mobile width
   - observation: A fresh 390×844 render of `/assignments` cuts off the page description, the `Completed` filter, and the empty-state guidance at the right edge. The T4 toolbar declares three flexible buttons but no wrapping/min-width containment (`app/components/AssignmentsView.tsx:39`, `app/globals.css:678-680`, mobile overrides `app/globals.css:896-899`). The clipped guidance is not fully readable and the third filter is not fully operable in the visible viewport.
   - evidencePointer: `/tmp/t4-mobile.png`; `app/components/AssignmentsView.tsx:34-40`; `app/globals.css:678-680`; `app/globals.css:896-899`
   - required correction: Ensure the T4 list and its toolbar remain within the mobile content box at 390px (and the project minimum 320px), then recapture the complete route and verify all three filters and empty-state text without horizontal clipping.

## User outcome review

The desktop `/assignments` empty state is coherent with the existing restrained enterprise visual system, and the route is integrated into workspace navigation and breadcrumbs. Source inspection also confirms lesson, student, and enrolment entry points plus an explicit unknown-assignment state. The mobile failure prevents the same outcome from being usable across the existing responsive system, so the requested surface does not pass as shipped.

Form semantics are structurally sound in the current source: save/complete wait for service acknowledgement, unacknowledged writes produce `role="alert"` errors, successful writes use a polite live status, and buttons are disabled while busy (`app/components/TakeHomeSupport.tsx:69-105,122-124`). Current `worker/assignment-api.ts:108-137` also contains an idempotent already-completed response path, so the older blocker in `.omo/evidence/T4-code-review.md` is stale and was not carried forward.

## Route and state checks

- `/assignments` and `/assignments/:assignmentId` are emitted by the fresh demo build.
- Workspace navigation and global breadcrumbs include Take-home (`app/components/AppShell.tsx`).
- Lesson, Student360, and enrolment views include T4 panels (`app/components/LessonView.tsx`, `app/components/Student360View.tsx`, `app/components/EnrolmentDetailView.tsx`).
- Empty list, filtered-empty, no-lesson-assignment, and unknown-detail states are explicit in source; rendered-HTML tests cover the route-level empty and not-found states.
- Permission-gated create/edit/complete controls use `assignments.manage`; list/detail reads remain part of the authenticated resource contract.

## Verification evidence

- `npm test`: PASS — fresh demo build, 126 application tests, 17 rendered-HTML tests.
- Fresh live demo route: `http://localhost:3000/assignments`, HTTP 200.
- Fresh captures: `/tmp/t4-desktop.png` (1280×900), `/tmp/t4-mobile.png` (390×844); both valid PNG files.
- `git diff --check`: PASS.
- Production deployment/authenticated Access/D1 interaction: not attempted and not claimed.

## Programming and AI-slop pass

Direct pass completed over T4 production code and tests using the programming and remove-ai-slops criteria. No deletion-only tests, removal assertions, tautological output-derived expectations, prompt/prose pins, or unnecessary production parsing/normalization were found. The rendered-HTML assertions are narrow route-output checks; the domain, remote-storage, API, and SQLite tests exercise distinct seams. Some T4 JSX is densely formatted and the service/repository modules are large, but those observations do not independently violate this review's stated visual/interaction criteria and are NOTES, not blockers.

The existing `.omo/evidence/T4-code-review.md` explicitly records both required skill perspectives and slop/overfit classes. Its historical completion-retry blocker no longer matches current `worker/assignment-api.ts:110,133-137`; its missing authenticated D1 mutation coverage remains an evidence limitation, not a blocker for this explicitly visual/interaction gate.

## Checked artifacts

- `app/assignments/page.tsx`
- `app/assignments/[assignmentId]/page.tsx`
- `app/components/AssignmentsView.tsx`
- `app/components/AssignmentDetailView.tsx`
- `app/components/TakeHomeSupport.tsx`
- `app/components/AppShell.tsx`
- `app/components/LessonView.tsx`
- `app/components/Student360View.tsx`
- `app/components/EnrolmentDetailView.tsx`
- `app/globals.css`
- `worker/assignment-api.ts`
- `worker/index.ts`
- `tests/rendered-html.test.mjs`
- `tests/t4-domain.test.mjs`
- `tests/t4-api.test.mjs`
- `tests/t4-remote-storage.test.mjs`
- `tests/t4-demo.test.mjs`
- `tests/t4-integrity-sqlite.test.mjs`
- `.omo/evidence/T4-code-review.md`

## Exact evidence gaps

- No authenticated production D1/browser mutation was run; local demo evidence must not be treated as live proof.
- Chrome command-line capture provided fresh visual output but not scripted focus-order or keyboard interaction traces. Source and lint inspection support basic semantics, but this does not erase the reproduced mobile clipping blocker.
- No T4-specific manual-QA matrix or fresh independent visual-review report was present in the evidence directory.
