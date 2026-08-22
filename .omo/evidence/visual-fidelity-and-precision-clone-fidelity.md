# Clone fidelity review — visual fidelity and precision

## Scope and artifact integrity

- Intent reviewed: correct the tablet Lessons layout, correct the progress-comparison chart, and preserve the Calm Professional theme with readable desktop, tablet, and phone layouts.
- Reference: the supplied defect image is a before-state diagnostic, not an exact pixel target. It visibly demonstrates the previous header and row-column collisions.
- Fresh captures directly inspected: the seven files in `.omo/evidence/visual-qa-lessons-progress-date/` named in the request.
- Capture validation: desktop captures are JPEG `1480×832`, tablet is JPEG `894×832`, and phone is JPEG `419×832`. All seven captures postdate the inspected source files (latest source: `app/globals.css` at 01:11:49; captures: 01:12:58–01:13:26 on 2026-08-21).
- The supplied compositor leaves a large blank area to the right (and below at the scaled phone/tablet captures). Per the requested instruction, this is not an `[evidence]` finding: the rendered surface itself remains readable.
- Source directly inspected: `app/components/LessonsView.tsx`, `app/components/ReviewsView.tsx`, `app/globals.css`, `app/page.tsx`, `app/lib/timezone.ts`, `app/components/ui.tsx`, and `DESIGN.md`.
- Patch provenance is unavailable: this checkout has no `.git` directory, and no changed-file list or full diff was supplied. This review therefore verifies the current surface, not the exact patch boundary.

## CRITICAL

None found.

## HIGH

1. **[product] The implementation is not rigorously token-driven.** The component system and `DESIGN.md` define a token layer, but the active stylesheet still uses numerous one-off spacing, sizing, and typography literals rather than those tokens. Examples include the status pill (`app/globals.css:283`), filter/search controls (`app/globals.css:289-298`), table cells and rows (`app/globals.css:300-307`), review-context and comparison-grid layout (`app/globals.css:584-588`), and the responsive table/card rules (`app/globals.css:698-739`, `app/globals.css:769-792`). This conflicts with the documented 4px spacing system and component-token requirement in `DESIGN.md:70-92`.

   **Concrete fix:** move recurring and feature-level values for control height/padding/gap, table cell padding/row rhythm, status-pill metrics, comparison-grid geometry, and mobile row geometry into named CSS custom properties; consume those properties at each selector. Keep raw color literals only in the root token definitions.

## MEDIUM

1. **[evidence] Exact patch provenance cannot be verified.** `/Users/javk/projects/tuition360` is not a Git worktree (`git status` returns “not a git repository”), and neither a changed-file manifest nor full diff accompanied the request. The current implementation can be reviewed, but claims limited to a particular revision cannot be independently confirmed.

   **Concrete fix:** supply a repository worktree or a complete patch/changed-file manifest with the next review request.

## LOW

None found.

## Verified visual behavior

- **Lessons desktop — `lessons-desktop.jpg`:** header, metric strip, filter controls, column headers, compact rows, pills, results, and row actions are visually separated and readable. This resolves the before-state’s overlapping table headings and stacked text.
- **Lessons tablet — `lessons-tablet.jpg`:** the rendered surface uses the dedicated four-column lessons-row grid in `app/globals.css:718-724`; student, lesson, programme, and completed status remain aligned without collision. Intentionally hidden result/last-activity fields are encoded at `app/globals.css:723`, rather than clipping within a squeezed table.
- **Lessons phone — `lessons-phone.jpg`:** the header action is full-width, metrics reduce to two columns, and lesson data becomes labelled blocks through `app/globals.css:788-791`. The first record is readable with no overlapping or clipped control in the rendered bounds.
- **Progress comparison — `reviews-student-j-desktop.jpg`:** line segments visually meet the 42/58/76 point centers. Source confirms the same normalized geometry: SVG x positions `[48, 300, 552]` in a `600` viewBox and DOM point positions `[8, 50, 92]` percent (`app/components/ReviewsView.tsx:11-18,25`), while the vertical mappings agree (`app/components/ReviewsView.tsx:13` and `app/globals.css:589-595`).
- **Baseline comparison — `reviews-student-m-desktop.jpg`:** the single baseline point and two dashed pending milestones are correctly shown without an invented connecting line (`app/components/ReviewsView.tsx:14-18,31-40`; `app/globals.css:595-596`).
- **Other supplied desktop surfaces:** dashboard, lesson detail, and both reviews captures retain the Calm Professional white panels, quiet cool-grey canvas, restrained navy primary action, teal earned-progress state, borders, and spacing hierarchy. The reusable live primitives are genuine (`Button`, `Panel`, `StatusPill`, and `ScoreBar` in `app/components/ui.tsx:11-107`); the source scan found no image, CSS `background-image`, or asset URL substitute in the inspected lessons/reviews/page styles.
- **Date copy:** the dashboard capture reads “Friday, 21 August 2026” and “Today, 21 Aug · GMT+8 Singapore”; `app/lib/timezone.ts:44-49` formats it with `Intl.DateTimeFormat`, and the Singapore server/default fallback is explicit at `app/lib/timezone.ts:19-27`.

## Recommendation

**REQUEST_CHANGES.** There are no observed product-level visual collisions or detached chart anchors in the supplied fresh captures, but the unresolved HIGH tokenization violation prevents approval of this as a rigorous design-system implementation.
