# T2 Screening + Curriculum Recommendation Gate Review

- recommendation: REJECT
- visualVerdict: REVISE
- reviewMode: read-only source and artifact inspection; no product files edited
- goalId: t2-screening-curriculum-recommendation
- reportPath: `.omo/evidence/t2-screening-curriculum-recommendation-gate-review.md`

## Original intent

Deliver a professional, existing-design-faithful Tuition360 T2 screening surface covering the screening list, draft assessment scoring, and completed curriculum recommendation. It must remain readable and usable across the supplied phone, tablet, and desktop widths, without clipping or overflow, with clear controls and accessibility-visible states.

## Desired outcome

All three states should preserve Tuition360's calm professional visual language, present a clear task hierarchy, reflow cleanly at each named viewport, expose unambiguous controls, and visibly distinguish current, completed, disabled, focusable, and status states.

## Success criteria

- V1: Professional existing-design fidelity and coherent hierarchy across all three states.
- V2: Readable responsive behavior at every supplied viewport, with no meaningful truncation, clipping, or horizontal overflow.
- V3: Controls and accessibility-visible states are clear and represented by source or artifact evidence.
- V4: Evidence artifacts are valid, fresh, and sufficient to support the claimed viewport review.

## Blockers

1. violatedCriterion: V2
   - observation: At the 768-wide draft assessment, the six-step workflow labels are visibly truncated (`Select asses…`, `Conduct ass…`, `Recommenda…`) rather than presenting readable step names or switching to the compact mobile treatment.
   - evidencePointer: `.omo/evidence/t2-visual/screenshot-1788367129060.png`, workflow row immediately above `STEP 3 OF 6`; `app/globals.css:482-486` forces six equal columns and `text-overflow: ellipsis`; the compact label-hiding treatment does not activate until `app/globals.css:907-911` under `@media (max-width: 600px)`.
   - userImpact: Tablet users cannot read several workflow-stage names, weakening orientation in a consequential six-step assessment flow.
   - concreteFix: Add a tablet treatment that preserves complete labels (for example, a wrapped/two-row or vertically described stepper), or intentionally switch to a compact accessible representation before labels truncate; then re-capture the 768 state.

## User outcome review

The list and completed recommendation surfaces are polished and consistent with the existing product: restrained navy/teal palette, compact data density, clear headings, semantic status pills, strong score/recommendation hierarchy, and sensible card/table reflow. The 375 list becomes readable record cards without horizontal overflow; the completed recommendation stacks cleanly and keeps actions visible.

The draft surface is strong at 375 and desktop widths, but the 768 workflow indicator does not meet the requested readability/responsive standard. Because this defect occurs in a primary orientation control at an explicitly requested viewport, the surface should be revised before visual approval.

## Direct remove-AI-slops and programming pass

- Production source is real React/DOM, not a raster or background-image substitute.
- Existing shared primitives (`PageHeader`, `ContextualNavigation`, `Panel`, `Button`, `StatusPill`, `ScoreBar`) and global tokens are reused; no visual-only production extraction or normalization was added for this surface.
- No deletion-only or requested-removal tests were found in the reviewed T2 rendered test.
- `tests/rendered-html.test.mjs:173-189` is narrow route/content smoke coverage. It verifies visible outcomes but does not prove responsive layout or interactions; it is not treated as visual evidence.
- Maintenance NOTE: `app/components/ScreeningView.tsx` is a large, dense multi-surface component with several one-line JSX blocks. That can burden maintenance, but it is not a blocker because no stated visual success criterion requires modularization.
- The current evidence set contains no T2-specific code-review report showing an explicit programming and overfit/slop pass. Direct review supplies that coverage; absence of a separate report is an evidence gap, not an additional blocker.

## Accessibility-visible states

- Source provides a global 3px `:focus-visible` outline for buttons, links, inputs, selects, and textareas at `app/globals.css:180`.
- The screening list table rows are keyboard-focusable and respond to Enter/Space in `app/components/ScreeningView.tsx`.
- Score inputs have screen-reader labels, numeric bounds, and `aria-invalid`; save feedback uses `role=status` and `aria-live=polite` at `app/components/ScreeningView.tsx:263-280`.
- Disabled primary action is visibly differentiated in the draft captures.
- Exact evidence gap: no supplied screenshot captures keyboard focus, hover, invalid/error, save-success, or decision-saving states. Source supports several of these, but their rendered appearance was not independently reproduced in this static review.

## Evidence artifacts checked

- Source: `app/components/ScreeningView.tsx`
- Styles: `app/globals.css`
- Render smoke test: `tests/rendered-html.test.mjs`
- Screening list: all five user-specified PNGs beginning `screenshot-1788367108308.png` through `screenshot-1788367108795.png`
- Draft assessment: all five user-specified PNGs beginning `screenshot-1788367128924.png` through `screenshot-1788367129462.png`
- Completed recommendation: all five user-specified PNGs beginning `screenshot-1788367149243.png` through `screenshot-1788367149782.png`
- Workspace state: current uncommitted diff and source mtimes
- ULW status: no ulw-loop plan exists, so the mandated fallback report location was used

## Evidence quality and exact gaps

- All 15 requested files are valid RGB PNGs and are newer than the reviewed source/styles.
- The files are full-page captures, so several pixel dimensions differ from the stated viewport dimensions. Examples: the stated 375x812 list is 375x1379; stated 1366x768 list is 1366x799; stated 1280x900 draft is 1280x1025; stated 375x812 completed view is 375x1635. This is tagged `[evidence]`, not `[product]`; width-based responsive inspection remains valid, but exact fold/viewport-height behavior is unproven.
- No reference mock or pixel baseline was supplied. Fidelity was therefore judged against the existing Tuition360 source design system and cross-state consistency, not pixel parity to an external target.
- No T2-specific manual QA matrix, executor report, notepad, or code-review report was found under the inspected evidence paths.
- Static screenshots cannot prove click behavior, keyboard traversal, focus restoration, or mutation persistence.

## Non-blocking notes

- [product] At 375, the completed header wraps `Student M` and `Communication Assessment v1` into narrow columns. It remains legible and does not violate a stated criterion, but a less compressed workflow context header would look more composed.
- [evidence] Full-page height mismatches should be documented in capture metadata so reviewers do not mistake document height for viewport height.

## Recommendation rationale

REJECT / REVISE is tied only to V2: an explicitly requested 768-wide viewport contains materially truncated workflow labels. The other observed limitations are notes or evidence gaps, not blockers.
