# Fresh clone / design-system fidelity review

## Verdict

**REQUEST_CHANGES**

This is a live React/DOM implementation with meaningful reusable primitives and state transitions, not a pasted screenshot.  It follows the reference's high-level navy, blue, teal, cool-grey application grammar.  It cannot be approved as a rigorous token-driven design system because the declared spacing/type/color system is routinely bypassed by undeclared raw CSS values.

## Artifacts independently inspected

- Reference theme: `/Users/javk/.codex/attachments/d0a77594-c5c4-4ee0-92ee-068034c16ef7/image-1.png` (1448 x 1086).
- Fresh visual captures: `.omo/evidence/visual-qa-clean/01-dashboard.png` through `.omo/evidence/visual-qa-clean/18-lesson-2-saved.png`, including the desktop dashboard/students/student-360/screening/curriculum/lessons/reviews/reports/content/administration/parent-report surfaces; mobile dashboard and parent-report surfaces; parent-accepted, staff-accepted, lesson-planned, and lesson-saved states.
- Machine evidence: `.omo/evidence/visual-qa-clean/qa-summary.json` (four observed journey steps; mobile `bodyClientWidth == bodyScrollWidth == 419`).
- Design contract: `DESIGN.md`.
- Render source: `app/page.tsx`, `app/components/*.tsx`, `app/globals.css`, and `app/layout.tsx`.

No Git repository or supplied diff was available in this checkout, so this is a current-snapshot fidelity review rather than a comparison to an identified change set.

## Findings

### CRITICAL

None.  I found no `<img>`, Next `Image`, CSS `url()`, or `background-image` route used to render the product surface. The pages are composed from JSX and CSS; interaction paths update React state in `app/page.tsx:18-48` and view-level state in the screen components.

### HIGH

1. **The system is not token-driven as required.** `DESIGN.md` says all spacing derives from named `--space-*` tokens and all typography uses the documented scale, but `app/globals.css` defines neither the spacing tokens nor a type scale. It instead distributes literal spacing and type values throughout the sheet: e.g. `app/globals.css:50`, `76`, `95`, `120`, `188`, `295`, and `597-670`. The same pattern appears in the responsive layer rather than expressing responsive token changes. This makes component extension prone to drift and fails the stated design-system contract.

2. **Semantic color variants are hard-coded outside the token layer.** Although the base palette exists at `app/globals.css:4-21`, many recurrent status/background/border colors bypass it: navigation text and opaque white at `50-71`; hover/danger values at `98-103`; icon/status ramps at `141-170`; table/progress/current-state values at `188-200` and `237-250`; and report/success surfaces at `456`, `509`, and `515-516`. These are not one-off asset colours; they are semantic variants that should be named and reused. This directly violates `DESIGN.md` Sections 2, 4, and 7.

### MEDIUM

1. **The documented primitive inventory is only partly embodied as reusable components.** The shared `ui.tsx` layer covers `Button`, `Panel`, `StatusPill`, `ProgressBar`, `ScoreBar`, and `EmptyState` (`app/components/ui.tsx:12-107`), which is good. However, `DESIGN.md` separately declares Data Table, Journey Timeline, Form Field, and Report Surface as primitives, while their structural markup and layout rules remain embedded in individual views (for example, student tables in `app/components/StudentsView.tsx:27-44`, journey structure in `app/components/Student360View.tsx:69-78`, and parent-report structure in `app/components/ParentReportView.tsx:9`). Those surfaces cannot yet be treated as contract-backed reusable primitives.

2. **The icon language does not faithfully match the reference's coherent outlined icon set.** The reference uses consistently drawn navigation/action icons, while the live UI renders assorted Unicode glyphs and a text gear, such as `app/components/AppShell.tsx:46,60-61`, plus glyphs throughout the views. The captures retain the intended compact navy rail but its iconography looks typographic and inconsistent rather than part of one component/icon system.

3. **Responsive evidence proves absence of body overflow at one mobile width, but not the documented all-surface mobile transformation.** `qa-summary.json` proves 419px body width equality and the opened mobile captures show the compact rail/topbar and stacked cards. It does not record viewport/browser metadata or demonstrate the mobile table, long journey, screening, curriculum, lesson, review, report, content, and administration states. This is an evidence gap, not a finding that horizontal overflow exists.

### LOW

1. **The review provenance is incomplete.** The working directory has no `.git` metadata and no changed-file list or full diff was supplied. This does not alter the current snapshot findings, but prevents verification that the inspected source/captures correspond to a particular proposed change set.

## What is good — do not regress

- The real component tree is credible: `AppShell` supplies shared navigation/chrome (`app/components/AppShell.tsx:6-69`), while `Button`, `Panel`, `StatusPill`, `ProgressBar`, and `ScoreBar` are used across views (`app/components/ui.tsx:12-107`).
- The accepted/recommended/enrolled/lesson-completed transitions are actual state updates, not static alternate screenshots: `app/page.tsx:18-48`; the observed captures corroborate parent acceptance, staff acceptance, planned lesson, and saved lesson states.
- The live surfaces consistently preserve the reference theme at a high level: structural navy rail, restrained medium-blue actions, teal progress/completion, cool-grey canvas, white bordered panels, dense data tables, and a parent report surface.
- Mobile has a genuine layout transformation in CSS (`app/globals.css:556-670`) and the inspected mobile captures show a compact navigation treatment and stacked content. The machine assertion reports no body-level horizontal overflow at 419px.

## Approval blockers

1. Replace the raw spacing, typography, and recurring semantic colour values with declared design tokens, then use those tokens throughout `app/globals.css`.
2. Promote the primitives promised by `DESIGN.md` (at least Data Table, Journey Timeline, Form Field, and Report Surface) into reusable contract-backed components, or accurately narrow the documented primitive inventory.

