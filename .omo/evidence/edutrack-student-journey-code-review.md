# EduTrack Student Journey code-quality review

## Outcome

- codeQualityStatus: BLOCK
- recommendation: REQUEST_CHANGES
- target revision: `e7003a5840460ba5f4cc865d8f672b263f509495` — **not independently verifiable**

## Scope and evidence actually verified

The requested commit cannot be inspected: `/Users/javk/projects/tuition360` has no `.git` directory, so `git show`, `git diff`, status, parent, scope, and target-object verification are unavailable. No archive or full diff for `e7003a...` was provided. The supplied claim that local checks passed contained no artifact paths; it was therefore treated as untrusted.

I inspected the current source snapshot and re-ran:

- `npm test`: PASS — production build and 5/5 Node tests.
- `npm run lint`: PASS.
- `npx tsc --noEmit --incremental false`: PASS.

These checks verify the present working snapshot only, not the claimed commit.

## Skill-perspective check

Ran: `omo:programming` TypeScript criteria and `omo:remove-ai-slops` review pass.

- Programming perspective: **violated**. The user-visible comparison data is modelled as student-initial conditionals and literals in `ReviewsView`, rather than typed recorded review data; tests mirror source expressions rather than observable behavior.
- Remove-ai-slops perspective: **violated**. `getComparisonPoints`, `getReviewContext`, and `getComparisonScores` duplicate/interpret source data in the presentation layer, while the new regression test only proves the exact replacement text. This is needless production data extraction/duplication and false-confidence coverage.
- No deletion-only or requested-removal-only tests were found. No untyped escape hatch, broad catch, parser/normalizer, or needless abstraction was found in the reviewed source.

## Findings

### CRITICAL

None.

### HIGH

1. **The exact commit is not reviewable.** The workspace has no Git metadata, and no immutable archive or full diff ties the inspected snapshot to `e7003a5840460ba5f4cc865d8f672b263f509495`. This prevents verification of both the claimed fixes and scope control. The claimed success output also gave no artifact paths. Provide a Git-backed checkout or a complete target-commit patch plus command-log and visual-evidence paths.

2. `app/components/ReviewsView.tsx:45-49` presents category values as recorded student baselines, but `StudentRecord` has no category baseline/review fields. For example, Student M displays 58/64/60 as “Baseline” despite only a total screening score of 61 being recorded at `app/lib/demoData.ts:142-148`. This invents student-specific comparison data and directly conflicts with the requirement that progress comparisons use recorded baselines and pending milestones. Model these values as typed recorded data, or render an explicit not-recorded/pending state.

### MEDIUM

1. `app/components/ReviewsView.tsx:32-49` duplicates review scores and milestone context using student-initial branches. Although Student J’s screening point now correctly uses `student.screeningScore`, its remaining 58/76 values and review context are independently repeated rather than derived from a typed record (`app/lib/demoData.ts:121-127`). This will silently become inaccurate when the data changes. Keep review/milestone records with the student and derive the view from them.

2. `tests/rendered-html.test.mjs:45-56,70-76` reads TypeScript source and pins expression text. It is implementation-mirroring/tautological coverage: behavior-preserving refactors fail, and a broken client interaction, persistence flow, or incorrect rendered pending state can pass. Replace with user-observable tests for dashboard navigation, drawer open/close, timezone persistence/date formatting, lesson list-to-detail navigation, and recorded-versus-pending review rendering.

### LOW

1. `app/components/LessonsView.tsx:61` opens a row on Space without `preventDefault()`, unlike the review table. Keyboard activation can also scroll the page. Prevent the default Space action before opening.

2. `app/lib/timezone.ts:5` permanently labels Sydney as GMT+10 even during daylight saving (GMT+11). The IANA formatter correctly handles the actual date; the display label does not.

## Positive checks

- Drawer state starts closed and its focus management is implemented in `app/components/AppShell.tsx:19-60`.
- The lesson list is based on real `StudentRecord.lessons`, filters records, and routes to the selected lesson in `app/components/LessonsView.tsx:8-69` and `app/page.tsx`.
- Singapore is the default server/client fallback and dates use IANA timezone formatting in `app/lib/timezone.ts:19-49`.
- The dashboard summary cards are buttons with navigation callbacks in `app/components/DashboardView.tsx`.

## Blockers

- Supply a verifiable Git checkout, immutable target archive, or full diff for `e7003a5840460ba5f4cc865d8f672b263f509495`, together with artifact paths for the claimed successful checks.
- Stop rendering invented category baseline scores; persist typed per-student review/baseline values or render them as pending/not recorded.
