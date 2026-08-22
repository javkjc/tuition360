# Final gate review: exact frozen navigation drawer

## recommendation

REJECT (REVISE).

## blockers

1. `violatedCriterion`: `C1-exact-frozen-source-revision`
   - Observation: Revision `4369bfa9830bc664545f32d0f50e88e01eb8252a` cannot be reproduced or tied to the inspected source. The workspace has no `.git`; both `git rev-parse HEAD` and `git cat-file -t 4369bfa9830bc664545f32d0f50e88e01eb8252a` fail. `metrics.md` states the commit but supplies no source hashes, archive, bundle, or diff proving the current files are that commit.
   - `evidencePointer`: `.omo/evidence/visual-qa-nav-drawer-final/metrics.md:3`; missing `/Users/javk/projects/tuition360/.git`. Inspected SHA-256: `DESIGN.md` `2caa2a77432189b950383484da5231fe3276499c20f4254f7cc02d7a410ee989`; `AppShell.tsx` `b0cbed7af6f169c83cc821060a8e63584cbaaeaad8e4c1e8f0026dc409b99522`; `globals.css` `f67a6489a564e858f1952bb8369b52545f384f264061a1f8ba6e75aacbf3d6a9`; `demoData.ts` `398a2b6fd67b086e00828148be7d653ae233c5454cf6d25eae84be2e2bff78fc`.

## originalIntent

Final-gate exact frozen source revision `4369bfa9830bc664545f32d0f50e88e01eb8252a` for a Calm Professional, hidden-by-default, fully labelled navigation drawer using the specified source files and final visual, DOM, and keyboard evidence.

## desiredOutcome

An evidence-backed PASS showing the immutable requested revision renders a closed-by-default drawer, opens a labelled overlay at desktop/tablet/phone widths, preserves all nine routes, matches the supplied direction, avoids root overflow, and supports focus containment, Escape dismissal, and focus restoration.

## userOutcomeReview

The inspected current source and refreshed captures satisfy the user-visible drawer behavior. `AppShell.tsx` initializes closed, renders a semantic `aside` and ten labelled destinations, marks the active route, makes the main shell inert while open, wraps Tab/Shift+Tab, closes on Escape/backdrop/close/route selection, and restores focus. `globals.css` implements a 304px fixed overlay, scrim, reference palette, transform/opacity motion, and reduced-motion fallback. Native desktop/tablet/phone clips show complete labels. All nine route captures render expected route surfaces. Reported width metrics agree with source geometry. These observations cannot be certified as belonging to the exact requested Git revision because immutable provenance is absent.

## criterionReview

- `C1-exact-frozen-source-revision`: REVISE. The commit cannot be resolved or compared to workspace files.
- `C2-hidden-by-default-labelled-drawer`: PASS for inspected artifacts. Initial state is false; closed capture hides the drawer; open clips show Dashboard, Students, Screening, Curriculum, Lessons, Reviews, Reports, Communication, Administration, and Settings.
- `C3-keyboard-and-dismissal`: PASS for inspected artifacts. Source supports initial focus, bidirectional wrapping, Escape close, inert main content, and trigger focus restoration; `metrics.md` records the matching run.
- `C4-responsive-no-overflow`: PASS for inspected artifacts. `metrics.md` records equal body client/scroll widths at 1376, 831, and 390 pixels; native clips show a complete 304px drawer.
- `C5-reference-and-route-evidence`: PASS for inspected artifacts. Reference palette and labelled hierarchy are present; all nine routes were opened and inspected. The acknowledged blank IAB canvas was excluded from product judgment; native clips establish drawer geometry.

## direct remove-ai-slops and programming pass

The scoped source adds no speculative parsing/normalization, pass-through abstraction, swallowed exception, dead branch, duplicated route model, or implementation-mirroring production seam. Drawer logic is direct and typed. No drawer-specific tests exist in the packet, so no excessive, deletion-only, requested-removal-only, tautological, prose-pinning, or implementation-mirroring drawer tests were introduced. Large CSS size and Unicode glyph portability are maintenance notes, not violations of a stated drawer criterion. The existing final gate report explicitly covers programming/slop and overfit-test criteria; this review independently confirms them.

## checkedArtifactPaths

- `/Users/javk/projects/tuition360/DESIGN.md`
- `/Users/javk/projects/tuition360/app/components/AppShell.tsx`
- `/Users/javk/projects/tuition360/app/globals.css`
- `/Users/javk/projects/tuition360/app/lib/demoData.ts`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-nav-drawer-final/metrics.md`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-nav-drawer-final/comparison.md`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-nav-drawer-final/reference-calm-professional.png`
- All eleven state/native JPEGs in `.omo/evidence/visual-qa-nav-drawer-final/`
- All nine route JPEGs in `.omo/evidence/visual-qa-nav-drawer-final/pages/`
- `.omo/evidence/visual-qa-nav-drawer-final-clone-fidelity.md`
- `.omo/evidence/visual-qa-nav-drawer-final-gate-review.md`

## exactEvidenceGaps

- No Git object database, bundle, archive manifest, full diff, or commit-to-file hash mapping proves the inspected files are revision `4369bfa9830bc664545f32d0f50e88e01eb8252a`.
- `metrics.md` does not retain raw browser output or an executable capture transcript. This is a NOTE because behavior is independently supported by source and captures.
- The closed-state phrase “visibility hidden” is not retained as raw computed-style output, and CSS does not set `visibility: hidden`; closure is implemented with off-canvas transform, disabled pointer events, `tabIndex=-1`, and `aria-hidden=true`. This wording gap does not defeat hidden-by-default behavior.

## notepadPath

Not provided.
