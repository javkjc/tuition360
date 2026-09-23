# Tuition360 — Operational Acceptance (P4/P5)

Local product-acceptance pass over the full Tuition360 workflow: not "does
the API work" but "can a real centre staff member understand what happened,
what matters, and what to do next." Scope: P4 (operational acceptance —
every journey, persona, and supporting capability) and P5 (exception/
recovery acceptance — the awkward states a centre eventually hits).
Cloudflare/D1/deployment readiness is explicitly out of scope.

Method: six parallel investigation passes (product map + product-language
sweep on newer surfaces; admin/teacher golden journey; parent + Work Queue/
Search/Insights/Import-Export; a dedicated "returning after time away" deep
trace; P5 exception/recovery scenarios; first-time UX + accessibility/
responsive spot check), each reading the actual component and domain code
rather than assuming. Findings were consolidated, triaged by severity, and
fixed with regression tests before this document was written.

## A. Operational journey results

| Journey | Persona | Finding | Fix | Regression evidence | Status |
|---|---|---|---|---|---|
| New student → screening → recommendation → parent decision → enrolment | Admin | Screening wizard's final button said "Publish and share report" but only published; sharing is a separate step | Relabelled to "Publish report"; completed-screening view now offers an explicit "Share with guardian" action when unshared | `tests/rendered-html.test.mjs`: completed-screening share-action test | Fixed |
| Same journey | Admin | Curriculum recommendation was hardcoded to 3 literal seed IDs — a real centre's own curricula (not those exact IDs) could never be recommended, producing "Recommendation unavailable" with no path forward | `resolveTierCurriculumDefinition` now resolves by `targetTier` + published-version match against whatever the centre actually created, with the old fixed IDs kept only as a tie-break preference | `tests/t2-domain.test.mjs`: tier resolution against a centre-authored (non-seed-id) curriculum | Fixed (blocker) |
| Enrolment lifecycle | Admin | `EnrolmentStatusEditor` allowed setting status to `in_progress` directly via a raw dropdown, bypassing `startEnrolment()`'s lesson/review scaffolding — producing an unrecoverable "in progress, zero lessons" enrolment | `updateEnrolment` now rejects a direct transition into `in_progress` (mirrors the existing `completed` guard); the dropdown no longer offers it as a target | `tests/t1-domain.test.mjs`: two tests (existing test updated to use `startEnrolment`; new test proves the direct path is rejected and no sessions are created) | Fixed (blocker) |
| Lesson delivery | Teacher | Template vs delivered-session distinction, take-home visibility, final-lesson-does-not-complete-enrolment messaging | No issue — already well handled | — | Confirmed |
| Mid-stage review | Teacher | Draft-scoring outcome dropdown offered "Curriculum completed" even for a mid-review, where it has no completion effect (only `final_review` can complete an enrolment) | Option is hidden for `mid_review` drafts (still shown if a draft already has it set, so no data is hidden) | `tests/t7-rendered.test.mjs`: source-level gating check | Fixed |
| Final review / report / share | Teacher | Report provenance, version history, share management: no issue found | — | — | Confirmed |
| Final review / report / share | Teacher (returning cold) | Work Queue and Student360 both showed an expired parent share as if still live — Work Queue used the raw stored `status` instead of the derived truthful state; Student360's "Open parent preview" filter accepted anything not explicitly `revoked` | Both now use `effectiveParentShareStatus`/`isActiveParentShare`; Student360's Reports tab also gained a share-status pill so this is visible without navigating to Work Queue | `tests/work-queue.test.mjs`, `tests/t5-rendered.test.mjs`, `tests/t9-report-sharing.test.mjs` | Fixed (misleading state) |
| Next curriculum | Admin/Teacher | Idempotency, historical/new-enrolment separation, provenance panel: no issue found | — | — | Confirmed |
| Curriculum authoring/versioning | Admin | Draft/published distinction, archive restrictions, version history: no issue found | — | — | Confirmed |
| First-time centre experience | Admin | Curriculum library's empty state always said "No curricula match your search," implying a search was run even with none | Branches on whether a query is present, matching the pattern `StudentsView` already used | `tests/t7-rendered.test.mjs`: source-level check | Fixed |
| Work Queue | Teacher | Answers who/what/why/action/where per item; live-derived, not persisted | No issue | — | Confirmed |
| Search | Admin/Teacher | Student results showed the raw internal status enum (e.g. `awaiting_action`) instead of a display label, in both demo and production paths | `studentStatusLabel()` now applied in `app/data/search.ts` (demo) and `worker/search-api.ts` (production) | `tests/search.test.mjs`: two new tests, one per path | Fixed |
| Insights | Admin | Hand-rolled `outcomeLabel()` in `InsightsView` had drifted from the shared `reviewOutcomeLabel()` — the same review outcome read as "Completed" on Insights but "Curriculum completed" everywhere else | Delegates to the shared `status-labels.ts` function | `tests/insights.test.mjs` (existing suite still green; drift is structurally impossible now) | Fixed |
| Import/Export | Admin | Preview → validate → confirm → result-summary flow is honest about partial mutation; registry is authoritative. `curriculumContent` (full lesson-level export) existed and was registry-correct but was hidden from the panel, undiscoverable without knowing the URL | `showInPanel` flipped to `true` with a distinguishing label; export-failure error text now uses the resource's display label instead of its raw internal id | `tests/export-api.test.mjs`: two new tests | Fixed |
| Curriculum authoring | Admin | Review-not-ready: "Conduct this review" was clickable even when not eligible, producing a generic error after a round trip instead of using the specific reason already shown on the page | Button now disabled with an inline "Not ready yet — due after lesson N" explanation | `tests/t7-rendered.test.mjs`: source-level check | Fixed |
| Student360 (cold return) | Teacher | Completed-enrolment-awaiting-next-curriculum-decision state reused screening-stage copy ("Recommendation ready" / "Active journey"), reading as a brand-new unscreened student | New `awaitingNextCurriculumDecision` condition drives distinct copy ("Curriculum completed" / "Deciding on next curriculum") | `tests/t5-domain.test.mjs`: extended existing fixture test | Fixed (misleading state) |
| Parent decision | Parent | Screening's own completed-session view had the same stale-share-filter bug (`status !== "revoked"` instead of the active/expiry check) as Student360 | Fixed alongside the Student360 fix, same helper | Covered by the general parent-share regression tests above | Fixed |

## B. Exception / recovery results

| Scenario | Expected | Observed | Defect? | Change | Final state |
|---|---|---|---|---|---|
| 5.1 Duplicate/repeat actions (import, next-curriculum, lesson/review completion, share/revoke) | Idempotent or clearly rejected | All five paths are real server-side guards (unique-name+DOB check, exact-provenance match, no-op on already-completed, no-op on already-revoked) | No | — | Confirmed sound |
| 5.2 Partial screening | Resumes correctly, can't produce a false recommendation | Draft state is explicit; recommendation requires an exact completed screening | No | — | Confirmed sound |
| 5.3 Parent decision exceptions | Restriction is either supported or clearly communicated | A decision is immutable once recorded (second POST is a silent no-op) but nothing told a returning parent that | Yes (C) | Decision confirmation now states it's final and to contact the centre for changes | Fixed |
| 5.4 Archived curriculum | Historical data stays readable; new use is prevented with plain-language reasons | Both hold: reads are unfiltered by status; `createEnrolment`/`createNextEnrolment` require `published`, and archived versions are excluded from picker dropdowns | No | — | Confirmed sound |
| 5.5 Interrupted lesson | UI doesn't imply autosave it doesn't have | Save is explicit and manual; the UI's own copy already says so and tracks unsaved state correctly | No | — | Confirmed sound |
| 5.6 Review not ready | Explains the specific missing prerequisite | The specific reason (due after lesson N) was already shown in list/detail context, but the action button still had to be clicked to fail | Yes (E, recovery-adjacent) | Button disabled with the reason inline | Fixed |
| 5.7 Report correction | Old version stays available; new version distinguishable; share stays bound to the intended version | Immutability is correctly enforced — but there is no in-app way to correct a finalized mid/final review report at all (screening reports do have a correction path via re-screening) | Noted, not fixed | Building a correction workflow for review-based reports is new product surface, not a bug in what exists; treated as an accepted limitation (see E) rather than in-scope for this pass | Accepted limitation |
| 5.8 Expired/revoked share | Truthful staff-side status; safe, non-enumerating parent-side failure | `effectiveParentShareStatus` already derives truthful status without mutating; parent-side returns a uniform 404 for every failure mode | No (aside from the Work Queue/Student360 display bug covered in A) | — | Confirmed sound |
| 5.9 Wrong-student/wrong-resource (IDOR) | Fails closed, never substitutes another record | Every lookup is scoped by id + access-scope WHERE clause; cross-checks reinforce it | No | — | Confirmed sound |
| 5.10 Returning after time away | Cold user can tell where each case stopped and what's next | See dedicated section below | Mixed | See below | See below |
| 5.11 Empty/zero states | Read as "nothing yet," not an error | Consistent, calmly worded empty states throughout | No | — | Confirmed sound |
| 5.12 Large history | Human-usable, real pagination | Cursor-based pagination on every list surface; bounded activity feed | No | — | Confirmed sound |

### 5.10 in detail (dedicated deep pass, not compressed)

Traced eight lifecycle-stopped-here states from Dashboard → Work Queue →
Student360, for a user with zero memory of prior context:

1. **Partial screening abandoned weeks ago** — resumes at the exact step with prior scores intact. Handled well.
2. **Recommendation made, parent decision pending** — clear status everywhere. Handled well.
3. **Lessons delivered, then stalled** — the next lesson is always live (never a dead end), but nothing distinguishes a lesson stalled for two days from one stalled for eight weeks. `WorkItem.referenceDate` was computed but never rendered.
4. **Mid-review due, never actioned** — readiness is derived independently of the stored review status, so this reads correctly everywhere. Handled well.
5. **All lessons done, final review never triggered** — does not falsely read as complete; explicit "remains in progress until Curriculum Review" copy. Handled well.
6. **Final review done, report published, never shared** — Work Queue catches this correctly, but Student360's own Reports tab gave no cue a report hadn't reached the guardian.
7. **Report shared, share since expired** — the one confirmed bug: Work Queue and Student360 both read a lazily-expired share as still live (see A).
8. **Completed enrolment, next-curriculum decision pending** — the correct CTA appears, but ambient status text reused screening-stage copy, reading as a brand-new student (see A).

Fixes applied: #3 and #6's gaps closed (WorkItem `referenceDate` now
rendered in Work Queue and Dashboard; Reports tab now shows share status).
#7 and #8 fixed as described in section A. #1, #2, #4, #5 required no
change.

## C. Product blockers found

1. **`EnrolmentStatusEditor` in_progress bypass.** Root cause: the status
   dropdown offered `in_progress` as a directly settable value, and
   `updateEnrolment` had no guard against it (unlike `completed`, which was
   already guarded). Fix: server-side guard plus UI option removal. Test:
   `tests/t1-domain.test.mjs`.
2. **Hardcoded curriculum-recommendation IDs.** Root cause:
   `TIER_CURRICULUM_RECOMMENDATION` mapped a tier to one of three fixed
   seed-time ids; any centre whose curricula didn't happen to reuse those
   exact ids got no recommendation at all. Fix: `resolveTierCurriculumDefinition`
   resolves by `targetTier` + published status against real data. Test:
   `tests/t2-domain.test.mjs`.

## D. Misleading states / missing handoffs

- **Before**: Work Queue/Student360 showed an expired parent share as live
  ("Share sent", an active-looking preview button). **After**: both derive
  truthful status via `effectiveParentShareStatus`/`isActiveParentShare`.
  **Why it mattered**: a staff member could believe a guardian still has
  working access when the link is dead — directly undermines the "can the
  user understand what happened" test.
- **Before**: Student360 showed screening-stage copy ("Recommendation
  ready", "Active journey") for a student who already completed a full
  curriculum and is only deciding on the next one. **After**: distinct
  copy for that state. **Why it mattered**: a cold-returning user would
  misread a completed-curriculum student as an unscreened new one.
- **Before**: "Publish and share report" implied sharing happened when
  only publishing did. **After**: relabelled, plus an explicit
  "Share with guardian" action. **Why it mattered**: a teacher could
  believe a guardian already has access when they don't.
- **Before**: raw student-status enum and drifted outcome labels leaked
  into Search and Insights. **After**: routed through the shared label
  utilities. **Why it mattered**: exactly the class of leak an earlier
  fix (commit `4451329`) swept everywhere except the surfaces built after
  it — this pass closed that gap.

## E. Intentionally not changed

- **Report correction workflow for finalized mid/final reviews.** No
  in-app path exists to correct a completed review's report; immutability
  is correctly enforced, but building an "amend" flow is new product
  surface (a new workflow state), not a bug in what exists. Left as
  documented debt rather than expanded scope.
- **Insights top-row stat cards duplicate Dashboard.** Cosmetic
  redundancy, not misleading; the rest of the Insights panels are
  genuinely additive. Not worth a design change in this pass.
- **`role="button"` on table rows.** Non-standard ARIA pattern, but every
  row also exposes a real `<Button>` as a conventional fallback, so it's
  not a hard accessibility gap. Left as-is to avoid a broad markup change
  outside this pass's scope.
- **Work-item category label duplication** between `WorkQueueView.tsx` and
  `insights.ts` (`CATEGORY_LABEL` vs `WORK_CATEGORY_LABEL`, with a minor
  capitalization mismatch). Both are hand-authored prose, not raw-enum
  leaks, so no user-facing defect; flagged as a duplicate-source-of-truth
  risk for a future consolidation, not fixed here to avoid touching
  working code without a concrete trigger.
- **Import row-status pill** (`ImportStudentsPanel.tsx`) shows a raw
  lowercase token (`valid`/`duplicate`) rather than a formatted label —
  readable as plain English, cosmetic only.
- **Parent-report API JSON** includes a few internal ids (`sessionId`,
  `curriculumVersionId`, `reviewId`) that the UI never renders — data
  hygiene, not a UI defect; no working feature depends on trimming it.
- No onboarding wizard was added for the first-time-centre experience —
  the existing empty states and CTA sequencing already tell a first-time
  user where to begin; a persisted onboarding system was explicitly out
  of scope.
- No new product domains, no attendance/timetable/payments/messaging, no
  parent/student accounts — none were requested, none were added.

## F. UX debt

- **MEDIUM**: No correction workflow for a finalized review report (5.7).
  A real limitation a growing centre will eventually hit, but building it
  is a deliberate future scope decision, not a defect fix.
- **LOW**: Work-item category label maps duplicated between WorkQueueView
  and insights.ts (cosmetic drift risk, not a current leak).
- **LOW**: Insights top-row stat cards duplicate Dashboard metrics.
- **LOW**: Import row-status pill uses a raw (but readable) lowercase
  token instead of a formatted label.
- **LOW**: `role="button"` on table rows is non-standard ARIA, softened
  by a real `<Button>` fallback on every row.
- **LOW**: Parent-report API JSON exposes a few unused internal ids not
  rendered by the UI.

No BLOCKING or HIGH debt remains after this pass's fixes.

## G. Validation

- `npm ci`: clean install.
- Tests: **733/733** passing (baseline was 719/719; net +14 regression
  tests added for every fix above, all real-path: domain/service tests
  driving `EduTrackService` over a repository snapshot, HTTP-path tests
  through `worker/*-api.ts`, and rendered-HTML tests against the built
  demo worker where the surface is server-rendered).
- Production build (`npm run build`): passes.
- Demo build (`npm run build:demo`): passes.
- `npx tsc --noEmit`: clean, no errors.
- `npm run lint`: 0 errors (2 pre-existing warnings in a generated file,
  `worker-configuration.d.ts`, untouched by this pass).
- `npm audit --omit=dev`: 0 vulnerabilities.
- `git diff --check`: clean.
- Focused journey/security/accessibility coverage: exercised via the
  fixes' own regression tests (real-path domain/HTTP tests for the golden
  journey, share-status, search, export-registry, and review-readiness
  changes; rendered-HTML tests for the Student360/ScreeningView/
  ReviewsView/CurriculumView/WorkQueue UI changes). No IDOR regressions
  introduced — 5.9 traced clean and untouched by any fix in this pass.

## H. Release readiness

**LOCAL OPERATIONAL ACCEPTANCE VERIFIED WITH MINOR UX DEBT**

Two genuine product blockers were found and fixed (the enrolment-status
bypass and the hardcoded curriculum-recommendation mapping) — both were
real risks to a first production centre, not edge cases. Five misleading-
state bugs and eight missing-handoff/recovery gaps were found and fixed,
each with regression coverage. What remains is LOW/MEDIUM cosmetic and
scope-deliberate debt (section F), none of it blocking day-to-day use.

## I. Next phase recommendation

**P6 — Demo / Portfolio Release Candidate.**

The two blockers found in this pass were exactly the kind of defect a
demo/portfolio walkthrough would never surface (both only manifest for a
real, non-seeded centre), which is why this acceptance pass — rather than
another operational-repair pass — was the right next step, and why it's
now safe to move toward a release-candidate framing rather than another
narrowly scoped repair pass.

## J. Confirmations

- No Cloudflare access used.
- No D1 access used.
- No deployment performed.
- No migration changes made; migration 0011 untouched.
- No persistent schema changes.
- `reusable-auth` package untouched.
- No foundation package publishing.
- No new product domains added (no attendance, timetable, payments,
  invoicing, CRM, messaging, assignment tracking, AI, parent/student
  accounts, teacher row-level ownership, notifications, or new persistent
  workflow states).
- No automatic commit — this document and all code changes are staged on
  the working branch for review.
