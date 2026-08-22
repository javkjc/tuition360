# EduTrack code-quality review

- Reviewed commit: `5f3d9e5133718ff52b76d12f7639cbcbaceb6d04`
- Review scope: typed student-progress data paths, routing, accessibility, CSS tokens/responsiveness, and test relevance.
- Reviewer status: `BLOCK`
- Recommendation: `REQUEST_CHANGES`

## Findings

### CRITICAL

None.

### HIGH

1. **Completed screenings lose the category data needed by progress and report views.**
   - `app/page.tsx:42-44` accepts only an overall `score` and updates only `screeningScore`; it never writes `screeningCategories` (nor passes the category scores collected by the screening UI). A student who completes the supplied workflow therefore reaches Student 360 and the parent report with all category values rendered as `—`, even though the screening result just displayed them. This violates the required typed screening/review score path and makes the real interaction inconsistent with the seeded demo records.
   - Required fix: carry the typed category profile through the completion callback and persist it on `StudentRecord`, then cover the user flow.

2. **The parent report is not driven by the selected student’s typed recommendation.**
   - `app/components/ParentReportView.tsx:10` always renders `Tier B · Foundation`, `Foundation Development Programme`, and associated Tier-B copy. The completion handler can create a Tier A or Tier C record (`app/page.tsx:43`), but its parent report still claims Tier B/Foundation. This is a directly incorrect student-specific report, not merely demo presentation.
   - Required fix: derive the tier, programme, and report copy from the `StudentRecord` (or a typed recommendation model) and exercise at least distinct Tier A/B/C fixtures.

### MEDIUM

1. **Category values and displayed deltas contradict the recorded screening baseline.**
   - `app/lib/demoData.ts:128-129` records Student J's screening categories as `58/64/60`, then its latest-review categories as `58/55/60` while declaring deltas `+16/+11/+14`. `app/components/Student360View.tsx:57-81` and `app/components/ReviewsView.tsx:44-59` display those values together as progress. If deltas are progress from the visible screening baseline, they should be `0/-9/0`, not positive improvements. The current model has no typed field naming an alternative baseline, so the UI is misleading.
   - Required fix: either compute/validate deltas from the two typed profiles or model and label the actual comparator explicitly.

2. **The fifth test is implementation-mirroring source-regex coverage, not behavior coverage.**
   - `tests/rendered-html.test.mjs:70-80` reads `ReviewsView.tsx` and asserts the exact return expression. It passes if the view never renders the chart or maps the values incorrectly elsewhere, and blocks harmless refactors. This is a `remove-ai-slops` and `programming` test smell. Replace it with a rendered or interaction-level assertion that selects two students and verifies recorded, pending, and category values in the visible chart.

### LOW

None.

## Skill-perspective check

- `remove-ai-slops`: ran. The diff has no deletion-only tests or unnecessary parsing/normalization, but the source-regex test above is tautological/implementation-mirroring and creates false confidence.
- `programming` (TypeScript): ran with the TypeScript criteria. The latest diff uses type-only imports and avoids `any`, assertions, and suppression escapes; however, the same brittle implementation-mirroring test violates its testing perspective. The production data path also fails to preserve the typed category model across the screening boundary.

## Other verified observations

- Responsive/token implementation is present: shared CSS variables, mobile/tablet breakpoints, hidden-by-default drawer, focus-ring styling, skip link, reduced-motion handling, and drawer focus containment were inspected.
- Dashboard summary cards route via real buttons; Lessons routes to a list and to lesson details.
- Timezone defaults to `Asia/Singapore` and renders the current date through `Intl.DateTimeFormat`.
- `DESIGN.md` explicitly describes parent access as simulated; no production-auth claim was assessed.
- Independent checks at the reviewed SHA: `npm run lint`, `npx tsc --noEmit`, and `npm test` all passed. The test command rebuilt the app and reported 5 passing tests. These checks do not cover the HIGH findings.

## Blockers

1. Preserve typed category scores when a screening is completed, and verify the resulting Student 360 and parent-report values.
2. Remove hard-coded parent-report tier/programme data so each report is derived from the selected student's typed record.
