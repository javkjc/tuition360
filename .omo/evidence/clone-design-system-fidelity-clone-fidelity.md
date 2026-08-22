# Clone / Design-System Fidelity Review

**Recommendation: REQUEST_CHANGES**

## Scope and evidence inspected

- Reference theme: `/Users/javk/.codex/attachments/d0a77594-c5c4-4ee0-92ee-068034c16ef7/image-1.png` (valid 1448×1086 PNG).
- Design contract: `DESIGN.md`.
- Render tree and styling: `app/page.tsx`, `app/layout.tsx`, `app/globals.css`, every `app/components/*.tsx`, and `app/lib/demoData.ts`.
- Required captures: `.omo/evidence/visual-qa-final/01-dashboard.png` through `14-parent-report-mobile.png`.
- Additional evidence checks: file signatures/dimensions, source/capture modification times, a search for raster-rendering techniques, and the bundled image-diff tool.

The requested full diff could not be inspected: this checkout has no usable Git worktree (`git -C . rev-parse --show-toplevel` returns “not a git repository”). No diff artifact was supplied.

## Findings

### CRITICAL

None. The implementation does not paste the supplied reference into the product: the source search found no `background-image`, `url(...)`, `data:image`, `<img>`, `<Image>`, canvas, or `toDataURL` use in `app/`.

### HIGH

1. **The required visual-evidence set is invalid, so desktop and mobile visual fidelity cannot be approved.** Every required file named `01-dashboard.png` through `14-parent-report-mobile.png` has JPEG/JFIF bytes, not PNG bytes. The visual-QA image-diff tool fails on `01-dashboard.png` with `not a PNG file (bad signature)`. Direct inspection also shows a broken composition: desktop captures have the staff shell only in the left portion of a 1673px-wide frame with a duplicate/clipped slice at far right; `13-dashboard-mobile.png` and `14-parent-report-mobile.png` repeat lower portions of their pages. This is an evidence failure, not proof that the DOM itself duplicates.

   - Affected artifacts: `.omo/evidence/visual-qa-final/01-dashboard.png` through `14-parent-report-mobile.png`.
   - Blocker: regenerate a valid, fully composited PNG capture for each required surface at documented viewport sizes, with no duplicated regions, then perform reference comparison from those captures.

2. **The delivered stylesheet is not token-driven as required.** `DESIGN.md:73-84` defines `--space-1` through `--space-10`, but `app/globals.css:3-23` defines no spacing tokens and the layout uses raw measurements throughout (for example `app/globals.css:50-103`, `120-200`, `237-250`, `272-315`, and `341-359`). Typography is likewise repeated as raw `px` values rather than type tokens. There are 56 raw color/alpha literals after the root token block, including independent surface, inverse-text, tint, border, and status values (`app/globals.css:50-71`, `141-170`, `188-200`, `237-250`, `290-315`, `341-359`, `440-456`, `509-526`).

   - Blocker: make the documented spacing, typography, inverse, tint, border, and state colors runtime tokens and have component rules consume them; raw literals must not carry independent design decisions.

### MEDIUM

1. **The review cannot establish the requested rendered visual fidelity against the reference.** The source does encode the reference’s broad grammar—224px navy rail (`app/globals.css:49-50`), white panels (`107`), compact operations table (`186-200`), blue action (`98-99`), and teal progress (`199-200`). However, the invalid desktop frames cannot prove correct full-width composition, density, text sizing, or parent-report alignment. The reference is explicitly a theme rather than exact content, so no exact-copy finding is made; the evidence problem still prevents acceptance of the theme implementation.

2. **The icon primitive is text-glyph based rather than a reusable vector icon system.** `app/components/ui.tsx:3-9` renders arbitrary glyph strings; examples include a gear emoji in `app/components/AppShell.tsx:45-47` and other Unicode symbols. This does not match the reference’s crisp, consistent operations iconography and makes rendering/font fallback part of the visual system.

### LOW

1. **The source gives the same source-level icon wrapper every role, including interactive controls, but it does not consistently receive an explicit label.** For example, `app/components/AppShell.tsx:60-62` depends on button labels or `aria-label`, while generic glyph spans remain visually font-dependent. Keep the existing labelled interactive controls, but use a real icon set when correcting the component system.

## Verified good — do not regress

- The UI is a live React component tree, not a screenshot/raster clone. `app/page.tsx:50-64` routes live dashboard, students, 360, screening, curriculum, lesson, reviews, reports, content, administration, and parent-report views; state updates drive screening, parent decisions, enrolment, and lesson completion (`app/page.tsx:23-48`).
- Shared primitives are real and reused: `Button`, `Panel`, `StatusPill`, `ProgressBar`, `ScoreBar`, and `PageHeader` are defined in `app/components/ui.tsx:11-107` and `app/components/AppShell.tsx:71-96`, then used across surfaces.
- The staff-shell hierarchy is structurally sound: semantic `aside`, `nav`, `main`, `header`, and skip link occur in `app/components/AppShell.tsx:20-66`; the responsive rail-to-top-bar and table/timeline adaptations are encoded in `app/globals.css:556-676`.
- The major reference-defining workflow surfaces are present: dashboard, student list, student journey, assessment/screening, curriculum, lesson delivery, review/report, parent report, content, and administration. The broad calm navy/blue/teal operations language is recognizable in source and in the non-defective portions of the captures.

## Approval gate

Not satisfied. The two HIGH findings require correction before this can be approved: valid complete visual evidence is absent, and the stylesheet bypasses the documented design-token contract.
