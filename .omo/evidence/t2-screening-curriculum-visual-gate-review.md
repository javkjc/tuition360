# Tuition360 T2 Screening + Curriculum Recommendation Visual Gate Review

- recommendation: REJECT
- user-facing verdict: REVISE
- review mode: read-only product inspection; this report is the only artifact written
- reviewed at: 2026-09-03 (Asia/Singapore)

## Original Intent

Perform a read-only visual gate review of the current Tuition360 T2 Screening + Curriculum Recommendation surface using the supplied fresh screenshots. Evaluate professional fidelity to the existing product, hierarchy, readability, responsive behavior, overflow, controls, and accessibility-visible states, while distinguishing product defects from evidence artifacts.

## Desired Outcome

The screening list, draft assessment, and completed recommendation should remain visually professional, readable, coherent, and free of clipping or overflow across the supplied 375, 768, 1280, 1366, and 1440 widths, with controls and visible states consistent with the existing Tuition360 design system.

## User Outcome Review

The list and completed recommendation are strong across all supplied widths: hierarchy is clear, tables convert cleanly to mobile cards, controls stack without horizontal overflow, score and recommendation content remain readable, and status/disabled treatments are visually distinguishable. The draft assessment does not fully meet the responsive-readability outcome at 768px: all six workflow labels remain in one row and are visibly truncated (for example, `Select asses...`, `Conduct ass...`, and `Recommen...`). Mobile hides those labels and desktop has adequate width, isolating the defect to the tablet breakpoint.

## Blockers

1. **violatedCriterion: VQ-RESPONSIVE-READABILITY**
   - observation: The 768px draft workflow stepper truncates multiple step names, preventing the user from reading the workflow stages and reducing professional fidelity at a required viewport.
   - evidencePointer: `.omo/evidence/t2-visual/screenshot-1788367129060.png`; `app/globals.css:482-490` keeps six labeled columns with ellipsis, while the label-hiding rule is deferred until `app/globals.css:907-911` inside `@media (max-width: 600px)`; rendered by `app/components/ScreeningView.tsx:253`.

## Product Findings

- **[product] [blocking] 768px draft assessment:** workflow labels are clipped/truncated. This is the sole rejection reason.
- **[product] [pass] Screening list:** 375px cards retain student, status, outcome, and date without horizontal overflow; 768px uses a compact readable table; 1280-1440px restores the assessment column and balanced spacing.
- **[product] [pass] Draft form:** 375px score rows, inputs, textarea, buttons, helper text, and footer stack cleanly; disabled primary action is visibly distinct. At 1280-1440px the scoring rows and footer controls remain aligned and readable.
- **[product] [pass] Completed recommendation:** score hierarchy, criterion bars, recommendation, decision state, enrolment action, and published-record actions remain coherent from 375px through 1440px. No horizontal clipping is visible.
- **[product] [pass] Existing-design fidelity:** the surface consistently uses the established restrained light-enterprise palette, overlines, panels, status pills, compact typography, borders, and primary/secondary action hierarchy.
- **[product] [pass with evidence limitation] Accessibility-visible implementation:** native labels/screen-reader labels, `aria-invalid`, alert/status live regions, keyboard handling for screening rows, and a global focus ring for buttons/links/inputs/selects/textareas are present in source. The screenshots show disabled and status states, but no focused, hovered, invalid, saving, success, or error state was captured.

## Evidence Findings

- **[evidence] [non-blocking] Capture dimensions do not consistently match the viewport labels in the request because several are full-page screenshots.** Examples: the stated 375x812 list is actually 375x1379; the stated 1366x768 list is 1366x799; the stated 375x812 draft is 375x1219; desktop draft captures are 1025px high; completed captures are 1635/1538/1419px high. PNG signatures and widths are valid, and the extra height exposes the complete page, so this does not prove product overflow.
- **[evidence] [gap] No interaction-state screenshots were supplied for focus, hover, invalid score, save success/error, saving, accepted, or declined states. Static screenshots therefore cannot visually certify those states.
- **[evidence] [gap] No exact reference/mock was supplied. Fidelity was evaluated against the current Tuition360 design system and neighboring source conventions, not pixel parity to an external target.

## Independent Programming and AI-Slop Pass

- Directly inspected the current diff, `app/components/ScreeningView.tsx`, responsive CSS, and relevant rendered-HTML tests.
- No faked-image implementation, unnecessary extraction, custom parsing/normalization added solely for this visual surface, deletion-only test, or test that merely verifies a requested removal was found.
- Maintenance note: `app/components/ScreeningView.tsx` is dense and contains very long JSX lines, but that is not tied to a stated visual success criterion and is therefore a NOTE, not a blocker.
- False-confidence note: `tests/rendered-html.test.mjs` asserts static prose/content presence for the T2 surface. These checks do not prove responsive layout or interaction behavior and are not treated as visual evidence. This is a NOTE, not a blocker for the stated visual gate.
- No T2-specific code-review report or manual-QA matrix was found under `.omo/evidence`; the supplied screenshot set and this direct source/slop pass provide the review basis. Missing report coverage is recorded as an evidence gap, not an independent blocker.

## Checked Artifacts

- Source: `app/components/ScreeningView.tsx`
- Source: `app/components/Student360View.tsx`
- Styles: `app/globals.css`
- Tests: `tests/rendered-html.test.mjs`
- Current worktree diff and status
- All 15 requested PNGs under `.omo/evidence/t2-visual/`:
  - list: `screenshot-1788367108308.png`, `...108441.png`, `...108559.png`, `...108677.png`, `...108795.png`
  - draft: `screenshot-1788367128924.png`, `...129060.png`, `...129195.png`, `...129329.png`, `...129462.png`
  - completed: `screenshot-1788367149243.png`, `...149377.png`, `...149514.png`, `...149647.png`, `...149782.png`
- Prior report inventory under `.omo/evidence/` was checked; no T2-specific code-review/manual-QA report was identified.
- ULW status: no active ulw-loop plan (`ULW_LOOP_PLAN_MISSING`), so the fallback evidence path was used.

## Exact Evidence Gaps

1. Actual viewport-clipped captures at 375x812, 1366x768, and the other mismatched heights.
2. Focus-visible screenshots for keyboard-reachable controls and clickable rows.
3. Hover screenshots for clickable rows/buttons.
4. Invalid-score, save-success/error, saving, accepted, and declined visual states.
5. A T2-specific code-review report explicitly covering programming and remove-AI-slops criteria.
6. A formal manual-QA matrix and notepad path for this T2 attempt.

## Final Recommendation

REJECT / REVISE until the 768px draft workflow labels are made readable (for example by switching to the compact label-hidden treatment at the tablet breakpoint or using a layout that preserves full labels). Re-capture the 768px draft after the responsive change; the other supplied surfaces do not require visual revision based on this evidence.
