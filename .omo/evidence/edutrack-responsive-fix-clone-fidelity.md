# EduTrack responsive-fix clone/design fidelity review

## Recommendation

**REQUEST_CHANGES** (user-facing verdict: **REVISE**)

## Scope and evidence independently inspected

- Design contract: [DESIGN.md](/Users/javk/projects/tuition360/DESIGN.md).
- Current stylesheet: [app/globals.css](/Users/javk/projects/tuition360/app/globals.css).
- Live dashboard/component structure: [DashboardView.tsx](/Users/javk/projects/tuition360/app/components/DashboardView.tsx), [AppShell.tsx](/Users/javk/projects/tuition360/app/components/AppShell.tsx), and [ui.tsx](/Users/javk/projects/tuition360/app/components/ui.tsx).
- Required captures, all newer than `app/globals.css`:
  - [.omo/evidence/visual-qa-responsive-fix/01-desktop-dashboard.jpg](/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/01-desktop-dashboard.jpg), 1376×774, valid JPEG, 2026-08-20 22:19:28.
  - [.omo/evidence/visual-qa-responsive-fix/02-tablet-831-dashboard.jpg](/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/02-tablet-831-dashboard.jpg), 894×1028, valid JPEG, 2026-08-20 22:19:45.
  - [.omo/evidence/visual-qa-responsive-fix/03-phone-dashboard.jpg](/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/03-phone-dashboard.jpg), 419×908, valid JPEG, 2026-08-20 22:20:03.
- Additional current artifact discovered during inspection: [.omo/evidence/visual-qa-responsive-fix/04-tablet-831-fullpage.jpg](/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/04-tablet-831-fullpage.jpg), 894×1749, valid JPEG, 2026-08-20 22:23:12.
- No Git worktree, changed-file list, full diff, or task notepad was present in this checkout. This is therefore a current-snapshot review, not a verified review of a particular patch.

The local server advertised by the workspace was inaccessible to the isolated browser (`ERR_CONNECTION_REFUSED`), so no independent live replacement capture could be obtained. That limitation does not invalidate the source findings or the visible defects in the supplied files.

## Findings

### CRITICAL

None.

The UI is not a raster or screenshot substitute. The dashboard is rendered as live JSX: [DashboardView.tsx:10](/Users/javk/projects/tuition360/app/components/DashboardView.tsx:10) composes shared `Panel` and `Button` primitives, and [DashboardView.tsx:82](/Users/javk/projects/tuition360/app/components/DashboardView.tsx:82) renders each lesson as DOM. [AppShell.tsx:20](/Users/javk/projects/tuition360/app/components/AppShell.tsx:20) supplies the semantic shell. A source scan found no `<img>`, `<Image>`, `canvas`, `background-image`, `url(...)`, or image-data route in `app/`.

### HIGH

1. **The supplied tablet and phone captures cannot prove the responsive fix.**

   In both required responsive files, the complete interface is visibly raster-scaled into roughly the left half of the canvas, leaving a large blank right region. This makes the type, wrapping, alignment, and usable width at the claimed viewport unjudgeable. The additional full-page 831px capture has the same half-width defect and repeats the lower Student overview/Attention queue area after a blank gap. The desktop capture does not show this compositor failure.

   This is an **evidence** failure, not proof that the live DOM has the same defect. It nonetheless blocks approval: a half-scale canvas cannot substantiate the claim that the 831px layout is readable.

   - Affected: [02-tablet-831-dashboard.jpg](/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/02-tablet-831-dashboard.jpg), [03-phone-dashboard.jpg](/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/03-phone-dashboard.jpg), and [04-tablet-831-fullpage.jpg](/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/04-tablet-831-fullpage.jpg).
   - Required correction: regenerate unscaled, fully composited captures at documented CSS viewport widths, with no blank canvas or repeated content, then re-review the 831px lesson rows at native scale.

2. **The responsive implementation is only partially token-driven, contrary to the declared system contract.**

   `DESIGN.md` says spacing derives from the named 4px tokens and documents the typography scale. The stylesheet does define token variables at [globals.css:3](/Users/javk/projects/tuition360/app/globals.css:3), but component and breakpoint rules routinely introduce raw values for spacing, typography, control geometry, and responsive placement. Representative examples include the button/panel/lesson-row values at [globals.css:150](/Users/javk/projects/tuition360/app/globals.css:150), [globals.css:163](/Users/javk/projects/tuition360/app/globals.css:163), [globals.css:174](/Users/javk/projects/tuition360/app/globals.css:174), and [globals.css:187](/Users/javk/projects/tuition360/app/globals.css:187), as well as the precise 831px timeline values at [globals.css:625](/Users/javk/projects/tuition360/app/globals.css:625) and compact-navigation values at [globals.css:645](/Users/javk/projects/tuition360/app/globals.css:645).

   The resulting visual language is broadly consistent, but the implementation is not rigorous enough to guarantee extension without drift. This is a design-system blocker under the requested token-driven criterion.

### MEDIUM

1. **The 1024px compact-navigation transition is numerically aligned with the documented breakpoint, but its visual contract is incomplete.**

   The breakpoint value is in `DESIGN.md`, and [globals.css:643](/Users/javk/projects/tuition360/app/globals.css:643) deliberately converts the 224px rail into an icon-only horizontal row at 1024px and below. At the same time, [AppShell.tsx:57](/Users/javk/projects/tuition360/app/components/AppShell.tsx:57) retains a separate top bar and reveals a second compact brand at [AppShell.tsx:58](/Users/javk/projects/tuition360/app/components/AppShell.tsx:58). This is a reasonable density strategy in source, but it is not the single “compact mobile header” described by the contract and the invalid captures prevent visual confirmation that the two stacked bars feel intentional at 831px.

   - Required clarification/correction: make the documented compact-navigation anatomy match the rendered tablet variant, then validate it in a correct 831px capture.

2. **Today’s lessons has a sound live layout, but the requested readability claim remains unverified.**

   [DashboardView.tsx:24](/Users/javk/projects/tuition360/app/components/DashboardView.tsx:24) reuses the shared `Panel`; [DashboardView.tsx:82](/Users/javk/projects/tuition360/app/components/DashboardView.tsx:82) supplies a genuine DOM row. Its structure is appropriate for the tablet grid: a fixed time, fixed avatar, flexible min-width-zero copy, and compact end-aligned action ([globals.css:187](/Users/javk/projects/tuition360/app/globals.css:187)-[globals.css:192](/Users/javk/projects/tuition360/app/globals.css:192)); the 831px media query retains this readable row model rather than applying the phone-only wrap at [globals.css:700](/Users/javk/projects/tuition360/app/globals.css:700).

   The scaled image suggests the longest programme wraps rather than colliding and the actions share an end edge, which is directionally correct. It is not valid enough to certify actual text size, line breaks, or button alignment at 831px.

### LOW

1. **The icon system is text-glyph based, so its visual rendering is font-dependent.**

   [ui.tsx:3](/Users/javk/projects/tuition360/app/components/ui.tsx:3) renders arbitrary glyph strings, and navigation supplies characters such as `⚙` in [AppShell.tsx:46](/Users/javk/projects/tuition360/app/components/AppShell.tsx:46). This is not responsible for the responsive evidence failure, but it weakens the documented Calm Professional system’s consistency across platforms.

## Verified good, preserve

- The desktop capture has the intended Calm Professional hierarchy: structural navy rail, quiet white workspace, restrained blue action treatment, teal status detail, dense bordered panels, and clear dashboard heading.
- The DOM hierarchy is real and reusable: shared `Button`/ `Panel` primitives ([ui.tsx:11](/Users/javk/projects/tuition360/app/components/ui.tsx:11), [ui.tsx:38](/Users/javk/projects/tuition360/app/components/ui.tsx:38)); semantic navigation and main content ([AppShell.tsx:20](/Users/javk/projects/tuition360/app/components/AppShell.tsx:20)); and three actual reusable lesson rows ([DashboardView.tsx:25](/Users/javk/projects/tuition360/app/components/DashboardView.tsx:25)).
- The intended 831px source strategy is coherent at a structural level: two columns for the primary dashboard grid at [globals.css:613](/Users/javk/projects/tuition360/app/globals.css:613), the third panel spans both columns ([globals.css:615](/Users/javk/projects/tuition360/app/globals.css:615)), and the phone-only lesson wrapping does not begin until 600px ([globals.css:684](/Users/javk/projects/tuition360/app/globals.css:684)).

## Approval blockers

1. Replace the malformed responsive screenshot set with native-scale, fully composited 831px and phone captures; include a full-page 831px artifact without duplicated content.
2. Reconcile raw responsive/component values with the named spacing, typography, radius, and motion tokens.
3. Validate and document the exact compact-navigation anatomy at 831px, including how the icon-only row and secondary top bar form one coherent hierarchy.

