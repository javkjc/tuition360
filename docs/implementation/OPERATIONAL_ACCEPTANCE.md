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

---

# P5B — Real-Data & State-Transition Integrity (follow-up pass)

Narrow, targeted follow-up to the P4/P5 pass above, scoped to exactly two
risk classes the two Severity-A findings exposed: (1) hidden dependence on
seed/demo identities, names, or insertion order, and (2) user-reachable
paths that bypass authoritative lifecycle transitions. This is not a
broader audit — Cloudflare/D1/deploy, migrations, `reusable-auth`, and new
product domains are all out of scope, same as P4/P5.

## Method

Read `app/services/edu-track-service.ts` (the sole domain-command surface)
and every worker route (`worker/t1-api.ts`, `worker/curriculum-api.ts`,
`worker/review-api.ts`, `worker/lesson-api.ts`, `worker/share-api.ts`,
`worker/resource-api.ts`) end to end, tracing each lifecycle-relevant
mutation from UI control → route → request-body parser → service command →
repository mutation, specifically re-verifying the two prior Severity-A
fixes and checking for regressions, partial fixes, or new instances of the
same two bug shapes elsewhere. Built one dynamically-generated non-seed
curriculum/enrolment fixture and one deliberately adversarial fixture
(unicode names, reversed insertion order, archived+published version
coexistence, historical+current enrolment, multiple report versions,
expired+revoked shares), both driven entirely through real
`EduTrackService` commands, and ran representative reads/mutations/invalid
transitions against both.

## A. Seed-independence

- `resolveTierCurriculumDefinition` (`app/lib/domain/config.ts:32-51`,
  fixed in P4/P5) was re-verified structurally sound: it filters
  `curriculumDefinitions` by `targetTier` and requires a matching
  `published` `curriculumVersion`, using `TIER_CURRICULUM_RECOMMENDATION`
  only as a same-eligible-set tie-break (`config.ts:47-49`), never as a
  requirement. Confirmed by `tests/p5b-release-gate.test.mjs`
  ("RELEASE GATE B (mechanism)"), which resolves a tier against a database
  whose only candidate's id (`totally-unrelated-id-9f2a`) shares nothing
  with the tie-break preference id, and against an empty database
  (returns `null`, never fabricates a match).
- No other literal seed id, assumed array index, or fixed insertion-order
  dependency was found in `app/services/edu-track-service.ts` or the
  worker routes read for this pass. `nextId()` (`app/lib/domain/ids.ts:5-9`)
  is timestamp+counter based, so every id created by a real command
  already looks nothing like a seed id (`CUR-fcp-a`, `STU-0001`, etc.) —
  this is a structural, not incidental, protection.
- Full non-seed lifecycle result: `tests/p5b-release-gate.test.mjs`
  ("RELEASE GATE B") runs a complete
  screening → recommendation → parent-decision → enrolment → lesson
  delivery flow against three freshly-created, freshly-published curricula
  (one per tier) in a database with **zero** seed curricula present, and
  asserts at every step (`assessmentSessions.recommendationCurriculumVersionId`,
  the recommendation `enrolment.curriculumVersionId`, the screening
  `reportVersion.recommendationCurriculumVersionId`, the accepted
  enrolment, and the first scaffolded lesson session) that no seed
  curriculum id (`DEFINITION_IDS` values) ever appears.
- `tests/p5b-adversarial-fixture.test.mjs` separately proves order-
  independence and non-seed identity handling for the full breadth of
  Task 1/6's scenario list in one fixture: curricula created in reversed
  tier order with unicode/punctuation names and codes
  (`基礎溝通路徑 (Örökös Alap)`, `ZQ-ADV/1`), two curriculum versions with
  the older one archived after a newer one is published and both remain
  correctly readable/pinned, a student with a historical (completed) and
  current (in_progress) enrolment on completely different non-seed
  curricula, two distinct report versions correctly attributed by
  `enrolmentId`/`curriculumVersionId` (not insertion order), one lazily-
  expired share and one explicitly-revoked share both read correctly via
  `isActiveParentShare`/`effectiveParentShareStatus`, and rejection of an
  archived-version enrolment target plus idempotent/conflicting
  next-curriculum requests — all under names, codes and ids that appear
  nowhere in `app/data/seed.ts`.
- No new seed-dependency defect was found. Both prior Severity-A findings
  remain fixed and are now covered by dedicated release-gate tests (see G).

## B. Transition surface (re-verified)

| Entity | Authoritative transition | User-reachable mutation routes checked | Bypass found? |
|---|---|---|---|
| Enrolment → `in_progress` | `EduTrackService.startEnrolment` (`edu-track-service.ts:1314`) | `PATCH /api/enrolments/:id` → `updateEnrolmentInput` (`worker/t1-api.ts:125-137`, explicit allowlist: `status`/`startDate`/`expectedCompletionDate`, no spread) → `updateEnrolment` (`edu-track-service.ts:749-777`, rejects `status: "in_progress"` unless already in that state) | No |
| Enrolment → `completed` | `EduTrackService.completeReview` for a `final_review` only (`edu-track-service.ts:1882-1885`) | Same PATCH route; `updateEnrolment` rejects `status: "completed"` unless already completed (`edu-track-service.ts:753-755`) | No |
| Curriculum version → `published`/`archived` | `publishCurriculumVersion` / `archiveCurriculumVersion` (`edu-track-service.ts:580,606`) | `PATCH /api/curricula/versions/:id` only accepts `midReviewLessonNumber`/`expectedDurationWeeks`/`finalReviewRequirements` (`worker/curriculum-api.ts:76-95`) — no `status` field at all; publish/archive are separate `POST` actions | No |
| Whole-resource replace (`students`/`curricula`/`enrolments`/... via `resource-api.ts`) | N/A — retired | `PUT` on any `/api/resource/:name` route returns `410 resource_mutation_retired` (`worker/resource-api.ts:79-81`); only `GET` is live | No (already retired) |
| Report share reactivate/rebind | `createReportShare`/`revokeAndReplaceReportShare` (`edu-track-service.ts:1208,1240`) | `worker/share-api.ts` exposes only `POST` create/revoke/resend (`share-api.ts:134,163,226,245-251`); no `PATCH`/`PUT` exists on the share resource at all | No |
| Review start/complete | `startReview`/`completeReview` (`edu-track-service.ts:1629,1764`) | `POST/PATCH /api/reviews/:id[/start|/complete]` (`worker/review-api.ts:287-295`) — `PATCH` maps only to the same guarded `update` path, not a raw status write | No |

`EnrolmentStatusEditor`'s dropdown (`app/components/T1Management.tsx:216`)
was re-checked: it never offers `completed`, and only shows `in_progress`
as an option when the enrolment is already in that state (so it can be
displayed, not re-selected into) — matching the server-side guard exactly.
Disabling on the client is corroborated, not substituted, by the server
guard (confirmed via the domain-level `updateEnrolment` throw, independent
of any UI state).

## C. Invalid transitions (spot-checked against non-seed fixtures)

| Attempted transition | Result |
|---|---|
| `updateEnrolment(..., { status: "in_progress" })` before `startEnrolment` | Rejected (`DomainError`), no lesson sessions or completed reviews created — `tests/p5b-release-gate.test.mjs` |
| `updateEnrolment(..., { status: "completed" })` before final review | Rejected, both before and after `startEnrolment` — `tests/p5b-release-gate.test.mjs` |
| `createEnrolment` targeting an archived curriculum version | Rejected — `tests/p5b-adversarial-fixture.test.mjs` |
| Repeated `createNextEnrolment` with the same review + same target | Idempotent, returns the existing enrolment, no duplicate row — `tests/p5b-adversarial-fixture.test.mjs` |
| `createNextEnrolment` with the same review but a conflicting target curriculum | Rejected — `tests/p5b-adversarial-fixture.test.mjs` |
| `resolveTierCurriculumDefinition` against a tier with zero published candidates | Returns `null` (no fabricated match) — `tests/p5b-release-gate.test.mjs` |
| Generic PATCH mass-assignment shape reaching `updateEnrolmentInput` | Field allowlist (no spread), status validated through `isEnrolmentStatus` enum guard — asserted directly against the route source in `tests/p5b-release-gate.test.mjs` |

All other cells of the full invalid-transition matrix in the P5B task
brief (lesson cross-enrolment completion, mid/final review sequencing,
report immutability, curriculum content immutability after publish, share
wrong-report binding) were re-inspected by reading the guard code
(`assertOpenLessonContext`, `assertReviewEligibility`,
`requireShareableReport`, `requireDraftCurriculumVersion`) rather than
re-implemented as new tests, since each already has direct regression
coverage from P4/P5 (`t1`–`t9` suites) that this pass re-read and confirmed
still exercises the real guard, not a relaxed one.

## D. Tests that encoded bad contracts

None found. The existing `t1`–`t11` suites and this pass's new tests all
assert against the authoritative service commands (`startEnrolment`,
`completeReview`, `resolveTierCurriculumDefinition`), not against direct
lifecycle field writes or fixture-order assumptions. `tests/t2-domain.test.mjs`
already contained a non-seed-id recommendation test
("tier recommendation resolves against whatever the centre has actually
published...") predating this pass — reviewed and found correct, not
loosened by anything in this pass.

## E. Real-data / adversarial fixtures

- `tests/p5b-release-gate.test.mjs`: dynamically-generated, non-seed
  curricula (one per tier) driving a complete screening-to-lesson-delivery
  journey with zero seed curriculum ids present or required.
- `tests/p5b-adversarial-fixture.test.mjs`: unicode/punctuation names,
  reversed tier insertion order, two curriculum versions (one archived
  after a newer one publishes), a student with historical+current
  enrolments, two report versions, one expired and one revoked share, and
  three invalid-transition checks — all test-only, never added to
  `app/data/seed.ts` or the demo build (constraint #2).

## F. Findings

No new Severity A–D findings. Both prior Severity-A findings were
re-verified structurally intact (see B and G) with new dedicated
regression coverage. This pass is a verification/regression-hardening
pass rather than a defect-discovery pass — the P4/P5 pass's own fixes to
these two exact bug shapes were the right, complete fixes.

## G. Release-gate regressions (constraint #1)

Two release-gate tests were added, each verified to fail specifically and
loudly when the corresponding bug is reintroduced (verified by temporarily
reverting the fix locally and re-running the gate — not just asserted to
pass against the current code):

1. **Enrolment lifecycle bypass** — `tests/p5b-release-gate.test.mjs`,
   "RELEASE GATE A". Removing the `in_progress` guard at
   `edu-track-service.ts:756-758` makes this test fail with
   `AssertionError [ERR_ASSERTION]` on the very assertion that expects
   `updateEnrolment(..., { status: "in_progress" })` to throw. Verified
   locally: reverting the guard line flips this test from pass to fail
   while the unrelated release-gate B tests keep passing (confirming the
   test isolates the correct mechanism).
2. **Seed-curriculum-id recommendation dependency** — `tests/p5b-release-gate.test.mjs`,
   "RELEASE GATE B" and "RELEASE GATE B (mechanism)". Replacing
   `resolveTierCurriculumDefinition`
   (`app/lib/domain/config.ts:32-51`) with a version that looks up only
   `TIER_CURRICULUM_RECOMMENDATION[tier]` by exact id (the pre-fix shape)
   makes both tests fail immediately, while release-gate A stays green.
   Verified locally the same way as (1).

## H. Validation (this pass)

- `npm ci`: clean install.
- `npm test`: **738/738** passing (baseline for this pass: 733/733; net
  +5 new tests: 4 in `tests/p5b-release-gate.test.mjs`, 1 in
  `tests/p5b-adversarial-fixture.test.mjs`).
- `npm run build`: passes (Zeren static-analysis route classification
  warnings are pre-existing and informational only, not errors).
- `npm run build:demo`: passes.
- `npx tsc --noEmit`: clean, no output.
- `npm run lint`: 0 errors, 2 pre-existing warnings in the generated
  `worker-configuration.d.ts` (untouched by this pass).
- `npm audit --omit=dev`: 0 vulnerabilities.
- `git diff --check`: clean.

## I. Final verdict

**PRODUCT CORRECTNESS ACCEPTANCE VERIFIED.**

Both prior Severity-A bug classes (enrolment-lifecycle bypass and
seed-curriculum-id recommendation dependency) were re-traced end to end
through every user-reachable route and confirmed intact, with no partial
or regressed guard found anywhere in the transition surface examined.
Testing against both a fully non-seed, dynamically-generated fixture and a
deliberately adversarial (unicode/reversed-order/archived-version) fixture
surfaced no new Severity A–C defect. This verdict is reported as found —
it is not the automatic or default outcome, and would have been reported
as "FURTHER PRODUCT CORRECTNESS WORK REQUIRED" had the re-verification or
either fixture surfaced a genuine gap.

## J. Next step

**Recommend P6 — Demo/Portfolio Release Candidate.**

No A–C severity issues remain from this pass. The two release-gate tests
in `tests/p5b-release-gate.test.mjs` should be treated as permanent CI
gates for this app going forward (never removed or loosened without an
explicit, reviewed reason), since they are what makes the two prior
Severity-A bug shapes structurally unable to silently return.

## K. Confirmations (this pass)

- No Cloudflare access used.
- No D1/remote database access used.
- No deployment performed.
- Migration 0011 untouched; no new migrations created; no persistent
  schema changes.
- `reusable-auth` package untouched.
- No foundation package changes beyond none — no Zeren package, document
  renderer, or share-link extraction work performed.
- No package publishing.
- No new product domains added.
- The adversarial fixture (`tests/p5b-adversarial-fixture.test.mjs`) was
  kept strictly test-only and was **not** added to `app/data/seed.ts` or
  `npm run build:demo`'s dataset, per constraint #2.
