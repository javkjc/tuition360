# Tuition360 T3.1 — final visual QA pass B

## recommendation

REJECT — user-facing verdict: **REVISE**. Confidence: **high (0.96)**.

## blockers

1. **violatedCriterion: VQA-FRESH-CURRENT — the four fresh raw-CDP captures must represent the current component/style source.**
   - Observation: `LessonView.tsx` was modified at 13:53:59 +0800, after the lesson captures at 13:51:13 and student captures at 13:50:59. The current source adds live-region semantics at line 221, but the supplied image set no longer establishes a final current-source visual pass.
   - evidencePointer: `/tmp/tuition360-t3-lesson-final-desktop.png`; `/tmp/tuition360-t3-lesson-final-mobile.png`; `/tmp/tuition360-t3-student-final-desktop.png`; `/tmp/tuition360-t3-student-final-mobile.png`; `/Users/javk/projects/tuition360/app/components/LessonView.tsx:221`.

2. **violatedCriterion: VQA-VISIBLE-DEFECT — inspect and clear any visible defect in the supplied captures.**
   - Observation: both 1280x900 captures contain the same translucent lower-centre overlay, obscuring lesson/activity content. Static PNGs do not prove whether it is product DOM or capture contamination, so clean replacement captures are required before final visual approval.
   - evidencePointer: `/tmp/tuition360-t3-lesson-final-desktop.png` (lower centre, over Delivery record); `/tmp/tuition360-t3-student-final-desktop.png` (lower centre, over Recent activity).

## originalIntent

Perform a strictly read-only final visual QA pass B over the same four raw-CDP desktop/mobile captures and current lesson/student component and style source. Check responsive reflow, page-level overflow, accessible labels, live status and alert semantics, status wording, completed-history read-only behavior, and visible product defects. Do not edit product code, deploy, or commit.

## desiredOutcome

Current-source evidence at 1280x900 and 375x812 for both Lesson and Student 360: contained responsive layouts, no page-level horizontal overflow, clearly named controls and regions, polite success announcements, assertive error announcements, coherent completion/review wording, and visibly read-only completed lesson history with unobscured captures.

## userOutcomeReview

- **Responsive reflow:** PASS in the supplied pixels and source. The lesson two-column layout collapses to one column by 1024px; Student 360 summary tiles collapse to one column by 600px. Cards remain inside the 375px viewport.
- **Horizontal overflow:** PASS at page level. The partially visible mobile `Reviews` tab is within the intentional `.tab-bar { overflow-x: auto; }` scroller, not body overflow. Long contextual breadcrumbs likewise use contained horizontal scrolling.
- **Accessible labels and messages:** PASS in current source. The delivery fieldset has a hidden legend, textareas have visible labels, custom activity and remove controls have specific names, Student 360 exposes a labelled tablist with selected-state tabs, success copy is `role=status` plus `aria-live=polite`, and errors use `role=alert`.
- **Status wording:** PASS. Lesson state reads `Completed`, `16 of 16 completed`, and `Completed history · read only`. Student 360 distinguishes `16 of 16 lessons` and `100%` from `Lessons complete · review pending`, while enrolment remains `In progress` and `Current enrolment`.
- **Read-only history:** PASS in current source. Completed state makes `editable` false, disables the activity fieldset and result/observation textareas, hides mutation controls, and exposes `History preserved`.
- **Visible defects/evidence:** REVISE. Both desktop frames are obscured by an unexplained lower-centre overlay. The current Lesson source is also newer than every supplied capture, preventing a final current-source approval.

## locatedFindings

- **[evidence] blocker:** all four captures predate the latest `LessonView.tsx` source revision.
- **[evidence] blocker:** identical translucent overlays obscure product pixels in both desktop captures; provenance cannot be established from the PNGs.
- **[product] pass:** responsive cards and grids reflow without visible page-level clipping or overflow.
- **[product] pass:** current success and error messaging uses `role=status`/`aria-live=polite` and `role=alert`, respectively.
- **[product] pass:** form controls, activity fieldset, remove buttons, and Student 360 tablist have accessible names/state.
- **[product] pass:** lesson-complete versus enrolment-review-pending wording is coherent and non-contradictory.
- **[product] pass:** completed lesson history is visibly labelled read-only and functionally disabled in source.
- **[product] note:** Student 360 tabs do not expose `aria-controls`/tabpanel relationships or arrow-key tab behavior. This is not an explicit success-criterion blocker for this pass.

## whatMustNotRegress

- `16 of 16 lessons` and `100%` must remain distinct from an enrolment still `In progress` pending review.
- Completed history must remain labelled read-only, with activity/result/observation mutation disabled and completion actions hidden.
- Mobile lesson content must stay single-column; Student 360 summary must remain stacked; tabs and breadcrumbs must keep overflow contained within their own scrollers.
- Visible labels, fieldset legend, item-specific remove labels, labelled tablist, polite success status, and assertive error alert semantics must remain.
- Storage success must remain acknowledgement-dependent, and in-flight duplicate actions must remain guarded.

## programmingAndSlopPass

The direct `omo:programming` and `omo:remove-ai-slops` pass covered the current component diff, related tests, and production code. No untyped escape hatch, deletion-only/requested-removal test, tautological assertion, implementation-mirroring test, speculative parser/normalizer, needless extraction, or dead-code addition was found in this visual scope. The acknowledgement and busy-state logic is purposeful, and the expanded tests exercise observable lifecycle/failure behavior. Large pre-existing component/style modules are maintenance notes, not violations of this pass's stated visual criteria.

The existing code-review report `/Users/javk/projects/tuition360/.omo/evidence/t3-lesson-delivery-code-review.md` explicitly records both required skill perspectives and the removal-only, tautology, implementation-mirror, polling, and unnecessary parsing/normalization classes. Its older false-success observation is superseded by current acknowledgement-aware source. Report coverage did not replace this direct pass.

## checkedArtifactPaths

- `/tmp/tuition360-t3-lesson-final-desktop.png` — valid RGB PNG, 1280x900, captured 2026-09-04 13:51:13 +0800.
- `/tmp/tuition360-t3-lesson-final-mobile.png` — valid RGB PNG, 375x812, captured 2026-09-04 13:51:13 +0800.
- `/tmp/tuition360-t3-student-final-desktop.png` — valid RGB PNG, 1280x900, captured 2026-09-04 13:50:59 +0800.
- `/tmp/tuition360-t3-student-final-mobile.png` — valid RGB PNG, 375x812, captured 2026-09-04 13:50:59 +0800.
- `/Users/javk/projects/tuition360/app/components/LessonView.tsx` — inspected current source; modified 13:53:59 +0800.
- `/Users/javk/projects/tuition360/app/components/Student360View.tsx`
- `/Users/javk/projects/tuition360/app/components/EnrolmentDetailView.tsx`
- `/Users/javk/projects/tuition360/app/globals.css`
- `/Users/javk/projects/tuition360/tests/.tmp-cdp-capture.mjs`
- `/Users/javk/projects/tuition360/.omo/evidence/t3-lesson-delivery-code-review.md`
- `/Users/javk/projects/tuition360/.omo/evidence/tuition360-t3-manual-qa.md`
- `/Users/javk/projects/tuition360/.omo/evidence/tuition360-t3-1-visual-qa-pass-a-gate-review.md`

## exactEvidenceGaps

- No unobscured replacement exists for either desktop capture.
- No supplied capture postdates the current `LessonView.tsx` revision.
- No capture shows an active success transition, failed alert, or in-flight disabled interval; these are source-supported only.
- The mobile lesson frame ends before the Delivery record/save bar, so mobile read-only controls and status live region are source-supported only.
- Static screenshots do not prove keyboard tab behavior, focus handling, or screen-reader announcements.
- No notepad path was supplied or discoverable.
- No ulw-loop plan exists (`ULW_LOOP_PLAN_MISSING`); the required fallback report path was used.
