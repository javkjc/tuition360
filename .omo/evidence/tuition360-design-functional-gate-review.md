# Tuition360 v3 design-system and functional-integrity gate review

- recommendation: REJECT (user-facing verdict: REVISE)
- originalIntent: Deliver a professional tuition-centre assessment/curriculum operations UI using the supplied calm-professional theme, with a responsive parent report and an observed Student M acceptance-to-enrolment-to-Lesson-1-completion journey that opens Lesson 2 cleanly, plus Student J history and Student A screening entry.
- desiredOutcome: A real reusable DOM/component implementation with coherent tokens/primitives, accessible desktop/intermediate/mobile behavior, trustworthy v3 captures, and a saved lesson-record contract that preserves Lesson 1 edits without leaking them into Lesson 2.
- userOutcomeReview: The current desktop build and Student M workflow substantially meet the intent. All 18 files are genuine viewport PNGs; captures 13-16 show parent acceptance, the staff accepted state, enrolment/edited Lesson 1, and a clean Lesson 2; captures 04 and 05 cover Student J history and Student A screening. Approval is blocked because the compact mobile navigation loses accessible names and the two mobile PNGs visibly occupy only about half their 451px canvas, so the supplied evidence does not prove the requested full-width responsive result.

## Blockers

1. violatedCriterion: `A11Y-MOBILE-NAV-NAMES`
   - observation: At widths <=820px, CSS applies `display:none` to the only text inside every staff navigation button. The glyph is `aria-hidden`, and the button has no `aria-label`, leaving icon-only mobile navigation controls without an accessible name.
   - evidencePointer: `app/components/AppShell.tsx:30-40`, `app/components/ui.tsx:3-8`, `app/globals.css:635-644`, `.omo/evidence/visual-qa-final-v3/17-dashboard-mobile.png`.
   - concreteFix: Preserve the label with a visually-hidden technique instead of `display:none`, or add `aria-label={item.label}` to each navigation button; verify names through the live accessibility tree at mobile width.

2. violatedCriterion: `RESPONSIVE-MOBILE-REPORT-EVIDENCE`
   - observation: Both 451x975 mobile PNGs render the application/report into roughly the left half of the bitmap and leave the right half blank. This conflicts with the requested responsive parent-report outcome and cannot be reconciled by the manifest's `bodyClientWidth/bodyScrollWidth = 419` claim alone.
   - evidencePointer: `.omo/evidence/visual-qa-final-v3/17-dashboard-mobile.png`, `.omo/evidence/visual-qa-final-v3/18-parent-report-mobile.png`, `.omo/evidence/visual-qa-final-v3/qa-summary.json:238-251`.
   - concreteFix: Correct the mobile screenshot scale/viewport pipeline, recapture both pages with content spanning the CSS viewport, and record matching screenshot pixels, CSS viewport, zoom, DPR, visualViewport width/scale, and body widths.

## Findings and notes

- `[product] HIGH` The mobile navigation accessibility failure above violates the explicit keyboard/accessibility contract in `DESIGN.md`.
- `[evidence] HIGH` The v3 mobile captures are genuine PNGs but malformed as responsive proof. Their signature and nominal dimensions do not establish correct visual scaling.
- `[product] MEDIUM` The take-home switch hides its input with `opacity:0` but defines no `.toggle input:focus-visible + span` style; the global focus outline targets the invisible input, so a visible keyboard focus indicator is not demonstrated. Evidence: `app/globals.css:95,492-497`. Fix by drawing focus on the visible track from the input's focus-visible state and keyboard-testing it.
- `[product] NOTE` Colors, typography, core spacing tokens, shell, Button, Panel, StatusPill, ProgressBar, and ScoreBar are reusable. Many component geometries still use raw pixel values and `app/globals.css` is oversized; this is maintenance debt but does not independently fail the stated theme outcome.
- `[evidence] NOTE` No intermediate-width capture was supplied. The 821-1024px CSS rules can be inspected at `app/globals.css:611-633`, but the rendered intermediate layout was not directly observed.
- `[evidence] NOTE` No Git metadata, changed-files/diff artifact, fresh v3 code-review report, manual-QA matrix, executor report, or notepad path was available. Existing review reports target older evidence sets. Direct source and v3 artifact inspection was therefore used.

## What is good

- All 18 v3 images have the PNG signature `89504e470d0a1a0a`; desktop images are 1376x774 and mobile images are 451x975.
- Desktop captures consistently realize the intended navy rail, blue actions, teal progress/status, cool-gray canvas, white bordered panels, and compact operational density. The reference was treated as a theme reference, not an exact pixel clone.
- The UI is a live React DOM/component tree. No raster UI substitution, `background-image`, canvas, or image-backed mock surface exists under `app/`.
- The Student M v3 sequence is internally consistent: 13 confirms parent acceptance; 14 shows staff state `Parent accepted · ready to enrol`; 15 shows Student M Lesson 1 with added `Sentence construction with examples`, an edited observation, and take-home switched off; 16 shows Lesson 2 in progress with no Lesson 1 observation or added activity. The keyed remount at `app/page.tsx:60` supports this isolation.
- Student J's historical journey is visible in capture 04 and represented in `app/lib/demoData.ts`; Student A's screening entry is visible in capture 05.
- Reduced-motion handling exists at `app/globals.css:757-759`; no needless decorative animation was found.

## Direct remove-ai-slops / programming pass

- `tests/rendered-html.test.mjs:45-56` is an implementation-mirroring/source-regex test. It proves only that a React key and selected signature strings exist; it does not drive acceptance, enrolment, completion, persistence, or Lesson 2 isolation. It creates false confidence but is not a blocker because the criterion is independently observed in v3 captures and source flow.
- `tests/rendered-html.test.mjs:33-43` is a removal/absence test for starter strings and a dependency. It guards a requested cleanup rather than user-visible behavior; note only.
- No tautological expected-value test, unnecessary production parsing/normalization, fake raster implementation, broad swallowed exception, speculative state abstraction, or deletion-only workflow test was found.
- `app/globals.css` is 759 lines and several TSX components compress large render functions into single lines. This creates maintenance burden under the programming/slop lens but is not tied to a stated user-visible success criterion.
- The older reports do mention design-system and slop/programming perspectives, but they review v2 or `visual-qa-clean`, not v3. Their coverage was not reused as v3 proof.

## Checks reproduced

- `npm test`: PASS; current Vinext production build completed and 3/3 Node tests passed.
- `npm run lint`: PASS.
- `npx tsc --noEmit`: PASS, no TypeScript errors.
- Direct signature check: PASS for all 18 v3 PNGs.
- Direct visual inspection: all 18 v3 PNGs plus the supplied reference inspected.

## Checked artifact paths

- `/Users/javk/.codex/attachments/d0a77594-c5c4-4ee0-92ee-068034c16ef7/image-1.png`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v3/01-dashboard.png` through `18-parent-report-mobile.png`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v3/qa-summary.json`
- `/Users/javk/projects/tuition360/DESIGN.md`
- `/Users/javk/projects/tuition360/app/`, including `page.tsx`, `globals.css`, `components/*.tsx`, and `lib/demoData.ts`
- `/Users/javk/projects/tuition360/tests/rendered-html.test.mjs`
- Prior reports under `/Users/javk/projects/tuition360/.omo/evidence/`, including `fresh-clone-design-system-fidelity-review-clone-fidelity.md` and `tuition360-gate-review.md`

## Exact evidence gaps

- No correctly scaled full-width mobile dashboard or parent-report capture.
- No live accessibility-tree evidence for the collapsed navigation or take-home toggle focus state.
- No intermediate-width rendered capture.
- No behavioral E2E test of the complete Student M workflow; current workflow confidence comes from fresh captures plus source tracing.
- No v3-specific independent code-review report/manual-QA matrix, changed-file diff, executor report, or notepad artifact.
- `omo ulw-loop status --json` returned `ULW_LOOP_PLAN_MISSING`; fallback report path used.
