# Tuition360 fresh final gate review

- recommendation: REJECT (user-facing verdict: REVISE)
- originalIntent: Ship a professional tuition-centre assessment and curriculum-journey app using the supplied calm-professional theme, with a real responsive staff/parent experience and an observed Student M path from parent acceptance through enrolment and Lesson 1 completion, plus Student J history and Student A screening entry.
- desiredOutcome: A reusable DOM/component implementation with coherent design tokens and primitives, valid fresh viewport captures for all 18 requested surfaces/states, and a functionally correct transition from Lesson 1 completion into the next lesson without cross-lesson state leakage.
- userOutcomeReview: The visual system and most product coverage satisfy the requested outcome: all 18 fresh captures are genuine PNGs; the navy/blue/teal/cool-gray/white-panel theme is consistent; mobile does not horizontally overflow; Student J and Student A are represented; and the UI is a live React component tree. The Student M lesson handoff is functionally wrong, however: completion advances the rendered prop to Lesson 2 while preserving Lesson 1 local form/saved state, so the final capture labels Lesson 2 as saved and carries Lesson 1's observation into it.

## Blockers

1. violatedCriterion: `FLOW-M-LESSON1-COMPLETION-INTEGRITY`
   - observation: Completing Lesson 1 changes the selected `lesson` prop to Lesson 2, but `LessonView` remains mounted and its `useState` values are initialized only once. The next rendered screen therefore reports Lesson 2 as `Saved`/completed and displays Lesson 1's observation and conducted state. This is visible in capture 18 and contradicts the required Lesson 1 planned/conducted/observation/take-home-to-completion flow.
   - evidencePointer: `app/components/LessonView.tsx:7-12`, `app/components/LessonView.tsx:13`, `app/page.tsx:42-46`, `app/page.tsx:60`, `.omo/evidence/visual-qa-clean/17-lesson-1-planned.png`, `.omo/evidence/visual-qa-clean/18-lesson-2-saved.png`, `.omo/evidence/visual-qa-clean/qa-summary.json`.

## Findings and notes

- `[product] HIGH` The Lesson 1 -> Lesson 2 transition leaks component-local state across lesson records. Capture 18 shows `Lesson 2: Listening and Response`, a `Saved` action/completed state, and the Lesson 1 observation text immediately after Lesson 1 completion.
- `[evidence] MEDIUM` `qa-summary.json` records `lesson_1_completed: true`, but does not assert the post-transition lesson identity/status or isolation of observation/conducted/take-home values. The screenshot itself disproves a clean completion handoff.
- `[product] NOTE` The design contract names spacing/type tokens, but `app/globals.css` uses many raw spacing, font-size, tint, and inverse-color literals. This is maintenance debt and incomplete token consumption, but the brief asks for tokens/primitives and a coherent system rather than banning all literals; it is not a blocker against the stated outcome.
- `[product] NOTE` Several visual-only controls are inert, including `Open full journey` (`setTimeout(() => undefined, 0)`). These were not named as required observed interactions, so they are scope notes rather than blockers.
- `[product] NOTE` The source uses font/Unicode glyphs as icons. This is less robust than a vector icon system but does not violate a stated success criterion.

## What is good

- All requested files `01` through `18` in `.omo/evidence/visual-qa-clean/` have genuine PNG signatures; desktop captures are 1673x1255 and mobile captures are 451x975. Their modification times are later than the inspected source.
- Direct inspection of all 18 images shows clean, non-stitched viewport frames and the intended calm operations language: navy rail, blue actions, teal progress/status, cool-gray canvas, white bordered panels, compact density, and a single-column mobile parent report.
- `DESIGN.md` defines the visual contract, primitives, states, responsive behavior, motion limits, and accessibility constraints. `app/components/ui.tsx` and `AppShell.tsx` provide reused Button, Panel, StatusPill, ProgressBar, ScoreBar, shell, and header primitives.
- The app is a real semantic React tree; no raster UI, background screenshot, canvas, or image substitution exists in `app/`.
- Responsive CSS changes the desktop rail to a compact mobile header and stacks tables/panels; `qa-summary.json` records `bodyScrollWidth = bodyClientWidth = 419`.
- Accessibility foundations include semantic buttons/labels, table captions/headers, landmarks, skip link, visible focus styles, status text in addition to color, progressbar ARIA, and reduced-motion handling.
- Motion is limited to interaction/state transitions; no needless decorative animation was found.
- Student J's historical journey and Student A's fresh screening entry are visible in captures 04 and 05 and supported by typed demo data/components.

## Direct remove-ai-slops / programming pass

- The only repository tests found are two rendered-HTML smoke/metadata tests in `tests/rendered-html.test.mjs`. They are narrow and partly prose/absence based; they do not exercise the requested workflow. They do not block by themselves, but they provide false confidence if cited as functional coverage.
- No deletion-only workflow test, tautological expected value, implementation-mirroring workflow test, unnecessary parsing/normalization, broad UI error swallowing, fake raster implementation, or speculative production abstraction was found in the reviewed app files.
- The prior review reports explicitly mention remove-AI-slops/programming checks, but both are based on the obsolete `.omo/evidence/visual-qa-final/` set and do not detect the new LessonView state-leak evidence. Report coverage therefore does not replace this direct pass.
- `app/globals.css` is oversized and several JSX modules are compressed into long single lines; these create maintenance burden but are not tied to the stated user-visible success criteria and remain notes.

## Checked artifact paths

- Reference: `/Users/javk/.codex/attachments/d0a77594-c5c4-4ee0-92ee-068034c16ef7/image-1.png`
- Source/design: `DESIGN.md`, `app/page.tsx`, `app/globals.css`, all `app/components/*.tsx`, `app/lib/demoData.ts`, `app/layout.tsx`
- Captures/evidence: every `.png` named `01` through `18` under `.omo/evidence/visual-qa-clean/`, plus `.omo/evidence/visual-qa-clean/qa-summary.json`
- Tests/config: `tests/rendered-html.test.mjs`, `package.json`, `tsconfig.json`
- Prior reports: `.omo/evidence/clone-design-system-fidelity-clone-fidelity.md`, `.omo/evidence/tuition360-visual-fidelity-gate-review.md`, prior contents of `.omo/evidence/tuition360-gate-review.md`
- ULW status: `ULW_LOOP_PLAN_MISSING`; fallback report path used.

## Exact evidence gaps

- No browser assertion proves that after Lesson 1 completion Lesson 2 starts as `In progress`/unsaved with Lesson 2-specific observation, conducted activities, and take-home state.
- No interaction/E2E test covers the Student M acceptance -> enrolment -> Lesson 1 completion transition; the two tests only inspect initial server-rendered HTML and starter metadata.
- No fresh code-review report or manual QA matrix was supplied for `.omo/evidence/visual-qa-clean/`; existing reports inspect the obsolete `.omo/evidence/visual-qa-final/` artifacts. Direct review of the clean set was therefore performed.
- No changed-files/diff artifact is available because this workspace is not a usable Git worktree; source and evidence were reviewed directly.
- No notepad path was supplied or found.
