# Tuition360 final gate re-review

- recommendation: REJECT (user-facing verdict: REVISE)
- originalIntent: Re-audit the exact latest source after the mobile Reviews row-action fix and accept only if no concrete product or evidence blockers remain.
- desiredOutcome: Fresh evidence proves the mobile Reviews action, no horizontal overflow, keyboard focus on the take-home toggle, and the previously reviewed workflow and quality gates.

## User outcome review

The requested CSS fix is present at `app/globals.css:716`: mobile `.data-table td.row-action` is `display: flex` and right-aligned. The new Reviews screenshot visibly contains the row chevrons. The new Lesson 1 screenshot visibly shows the focus outline and soft focus ring around the take-home toggle. Current build, typecheck, lint, and tests all pass.

One evidence blocker remains. `25-reviews-mobile.png` is a 451x975 PNG, but its rendered page occupies only approximately the left 225 pixels and ends at a visible vertical boundary; the remainder is blank. The packet's `qa-summary.json` still describes an older 390px-request/419px-inner-width capture and does not record viewport/DOM measurements for capture 25 or the claimed `rowActionVisible=flex`. Source inspection proves the CSS declaration but the malformed/undocumented frame does not independently prove a correct full-width mobile surface.

## Blockers

1. violatedCriterion: `mobile-surface-evidence`
   - observation: The fresh Reviews PNG is 451px wide but the document visibly occupies only about half the frame, and no capture-25-specific viewport/DOM record is present to explain or validate it.
   - evidencePointer: `.omo/evidence/visual-qa-final-v4/25-reviews-mobile.png`; `.omo/evidence/visual-qa-final-v4/qa-summary.json`

## Checked artifacts

- `.omo/evidence/visual-qa-final-v4/24-lesson-one-toggle-focus.png`
- `.omo/evidence/visual-qa-final-v4/25-reviews-mobile.png`
- `.omo/evidence/visual-qa-final-v4/qa-summary.json`
- `app/globals.css`
- `app/components/ReviewsView.tsx`
- `app/components/LessonView.tsx`
- `app/components/AppShell.tsx`
- `app/page.tsx`
- `tests/rendered-html.test.mjs`

## Reproduced checks

- `npm run build`: PASS
- `npx tsc --noEmit`: PASS
- `npm run lint`: PASS
- `node --test tests/rendered-html.test.mjs`: PASS, 3/3

## Skill-perspective checks

- visual-qa: Focus-ring evidence now passes; row-action presence passes; full-width mobile capture integrity remains blocking.
- programming: Typecheck/lint pass and the CSS fix is narrowly scoped.
- remove-ai-slops: No criterion-blocking slop or scope drift was found in the CSS fix. Existing source-regex tests remain a non-blocking false-confidence note because they do not exercise the browser.

## Exact evidence gap

- A fresh mobile Reviews capture whose raster is fully occupied by the requested viewport, accompanied by capture-specific `innerWidth`, `bodyClientWidth`, `bodyScrollWidth`, `rowActionVisible`, and screenshot dimensions.

## Notes

- The workspace has no `.git` directory, so commit `0c2863ae222d7af45189284ea54cf81499537e3e` cannot be independently matched to the local files.
- No ULW loop plan exists; this report uses the fallback evidence path.
