# EduTrack responsive fix gate review

- recommendation: REJECT (user-facing verdict: REVISE)
- review mode: read-only product review; no production files changed

## Original intent

Move the compact application-shell breakpoint from 820px to 1024px so the 831px tablet dashboard uses the compact top navigation instead of the desktop rail, while preserving a usable dashboard at desktop, tablet, and phone widths without overlap, clipping, or horizontal overflow.

## Desired outcome

Fresh, correctly sized captures should demonstrate a full-width dashboard at all three required viewports. The 831px tablet capture should show the compact shell and an unsqueezed Today's lessons panel. Desktop and phone should show no responsive regressions.

## User outcome review

The current CSS contains `@media (max-width: 1024px)` at `app/globals.css:643`, and the tablet capture visibly uses the compact top navigation. Within the rendered left-hand portion, Today's lessons is no longer squeezed, and no card-content overlap is visible. The desktop capture also appears coherent with no visible overlap, clipping, or horizontal overflow.

The gate cannot pass because both responsive evidence images are malformed for viewport QA. In `02-tablet-831-dashboard.jpg`, the application render ends at approximately x=447 within an 894px-wide JPEG, leaving approximately half the frame blank. In `03-phone-dashboard.jpg`, it ends at approximately x=209 within a 419px-wide JPEG, again leaving approximately half the frame blank; the compact navigation is cut at that boundary. These artifacts do not show the app occupying the asserted tablet/phone viewport and therefore cannot prove absence of clipping, overflow, or responsive regression at those widths.

## Blockers

1. violatedCriterion: `RESPONSIVE-EVIDENCE-VALID`
   - observation: Tablet and phone captures render the app into only the left half of the image, with a blank right half, so they are not trustworthy full-viewport evidence.
   - evidencePointer: `.omo/evidence/visual-qa-responsive-fix/02-tablet-831-dashboard.jpg`; `.omo/evidence/visual-qa-responsive-fix/03-phone-dashboard.jpg`
   - required resolution: Re-capture at the intended CSS viewports with capture scaling/device-pixel-ratio configured consistently, confirm the page fills the viewport, and retain viewport metadata.

2. violatedCriterion: `NO-CLIPPING-OVERFLOW-REGRESSION`
   - observation: Because the two responsive captures terminate at their half-width render boundaries, they cannot establish that tablet/phone navigation and dashboard content are free of clipping or horizontal overflow. The phone navigation is visibly cut at the render boundary.
   - evidencePointer: `.omo/evidence/visual-qa-responsive-fix/03-phone-dashboard.jpg` top navigation; `.omo/evidence/visual-qa-responsive-fix/02-tablet-831-dashboard.jpg` full frame
   - required resolution: Supply corrected full-width captures and, preferably, browser measurements showing `document.documentElement.scrollWidth <= document.documentElement.clientWidth` at 831px and the target phone width.

## Notes (non-blocking)

- Desktop (`1376x774`) appears visually sound in the supplied frame.
- The intended source rule is present at `app/globals.css:643-652`; the 831px compact-shell state is visibly activated.
- Direct remove-ai-slops/programming pass: the scoped production change is a breakpoint-value adjustment with no new abstraction, parsing, normalization, tests, comments, or implementation complexity. No slop/overfit or maintenance-burden finding is visible in the scoped source.
- No Git metadata is available from the workspace root, so the claimed one-line before/after diff could not be independently reconstructed. This is an evidence gap, not an additional blocker for the visual criterion.
- No executor report, code-review report, manual-QA matrix, or notepad path was supplied or found in the scoped evidence directory. Direct source and image review was performed; the missing reports do not independently block this narrowly stated visual gate.

## Checked artifacts

- `/Users/javk/projects/tuition360/app/globals.css`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/01-desktop-dashboard.jpg`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/02-tablet-831-dashboard.jpg`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/03-phone-dashboard.jpg`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-responsive-fix/` directory listing

## Exact evidence gaps

- Correctly composited, full-width tablet capture at 831 CSS pixels.
- Correctly composited, full-width phone capture at the asserted phone viewport.
- Capture metadata recording CSS viewport, device-pixel ratio, browser zoom, and screenshot output dimensions.
- Objective horizontal-overflow readings for tablet and phone.

