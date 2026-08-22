# EduTrack navigation drawer clone/design-system fidelity review

- recommendation: **REQUEST_CHANGES**
- user-facing verdict: **REVISE**
- review type: read-only current-snapshot review

## Scope and target

Target: a calm professional navy, labelled slide-over navigation drawer that is closed by default at every viewport, opens from a menu toggle over a scrim, has a close control and active route, contains keyboard focus, and does not introduce horizontal overflow. The design contract is `DESIGN.md`; no separate pixel-exact reference image or Figma target was supplied for this drawer.

## Evidence inspected

- Design contract: `DESIGN.md:13-105`.
- Render and interaction code: `app/components/AppShell.tsx:1-145`, `app/components/ui.tsx:1-106`, and `app/lib/demoData.ts:66-76`.
- Token and layout code: `app/globals.css:3-152, 767-769`.
- Fresh desktop states: `.omo/evidence/visual-qa-nav-drawer-final/01-desktop-closed.jpg` and `02-desktop-open.jpg`.
- Fresh native drawer states: `.omo/evidence/visual-qa-nav-drawer-final/05-tablet-831-drawer.jpg` and `08-phone-390-drawer.jpg`.
- All nine fresh route captures: `.omo/evidence/visual-qa-nav-drawer-final/pages/{dashboard,students,screening,curriculum,lessons,reviews,reports,content,administration}.jpg`.
- Related DOM-metric record: `.omo/evidence/edutrack-responsive-fix-final-gate-review.md:16-30` records `bodyClientWidth == bodyScrollWidth` at 831px and 390px and a full-width main shell. This was inspected as supporting evidence, not reproduced in a browser this review.

All listed final captures are valid JPEGs and timestamped 2026-08-20 22:55-22:56 +0800, after `AppShell.tsx` (22:53:46), `globals.css` (22:50:23), and `DESIGN.md` (22:39:03). The wide blank canvas in the desktop and route captures is the stated in-app-browser compositor artifact, so it was not used to judge responsive geometry. The native drawer captures and DOM facts were used for that purpose.

The workspace has no `.git` directory, changed-file manifest, full diff, or task notepad. This report therefore verifies the current source and artifacts, not patch provenance.

## CRITICAL

None. The drawer is a real live component tree, not a screenshot/raster/canvas/background-image substitute. `AppShell` renders an `aside`, native buttons, a `nav`, mapped route labels, and a separate scrim (`app/components/AppShell.tsx:69-141`). The reviewed drawer CSS itself contains no `background-image` or image URL.

## HIGH

1. [product] **Drawer spacing and geometry are not token-driven, so this is not a rigorous design-system implementation.**

   `DESIGN.md:74-85` requires spacing to derive from named 4px tokens, and `DESIGN.md:97-104` specifically assigns App Shell spacing to `--space-4` through `--space-6`. The new width and backdrop are correctly tokenized (`--nav-drawer-width`, `--overlay-drawer` at `app/globals.css:55-56`, consumed at `:107,112`), but drawer-specific geometry bypasses those tokens: raw `10px`/`8px` padding at `:121`, `2px` navigation gap at `:122`, and raw `10px` gap, `36px` minimum height, `10px` padding, and `5px` radius at `:123`; the lower drawer repeats raw `10px`, `52px`, `30px`, and `8px` values at `:128-129`.

   Required fix: express the drawer’s padding, gaps, control height, radius, and user-card geometry through named tokens documented in `DESIGN.md` and declared in `:root`, then use those tokens in the drawer rules.

## MEDIUM

1. [evidence] **Patch provenance is unavailable.**

   There is no Git worktree, full diff, changed-file list, or task notepad. Consequently, this review cannot verify that the inspected current snapshot is the exact claimed change set or establish whether any raw values predate it. Supply those artifacts for a change-isolated approval.

2. [evidence] **The supplied width facts are not accompanied by a machine-readable capture-specific metric artifact.**

   The inspected final-gate report records equality of `bodyClientWidth` and `bodyScrollWidth` and full-width main geometry at 831px and 390px, while the source supports that model through a fixed overlay drawer and `.main-shell { min-width: 0 }` (`app/globals.css:107-113,138`). That supports the requested no-root-overflow conclusion, but this review did not find raw capture-specific JSON/DOM output under `visual-qa-nav-drawer-final`. Retain it with the final capture packet to make the claim independently reproducible.

## LOW

1. [product] **Navigation icons are font glyphs rather than a stable icon primitive.**

   `app/lib/demoData.ts:66-76` supplies Unicode glyphs, and `app/components/ui.tsx:3-9` renders them as text. They are legible in both native drawer captures, so this does not presently impair drawer fidelity; it is a portability risk across operating systems/fonts.

## Verified good

- The drawer starts closed (`useState(false)`, `app/components/AppShell.tsx:19`) at every breakpoint; CSS makes it a fixed overlay and keeps it off-screen until `.is-open` (`app/globals.css:107-108`).
- Menu and close semantics are live and labelled. The menu declares `aria-expanded` and `aria-controls` (`AppShell.tsx:121-130`); the drawer and scrim each have a working close path (`:23-26, 83-85, 117`).
- Keyboard containment is implemented, not faked: main content becomes `inert`, focus enters the drawer, Tab/Shift+Tab cycles within it, Escape closes it, and close restores menu focus (`AppShell.tsx:28-60`). Closed drawer controls are removed from sequential tab order (`:66, 83, 98, 107, 117`).
- Active-route state is semantic and visual: each nav button receives `aria-current="page"` and `.is-active` (`AppShell.tsx:90-102`; `app/globals.css:126`).
- Width, navy, scrim, type, and key colors are token-driven. `--nav-drawer-width`, `--overlay-drawer`, `--navy-rail`, text, typography, and motion tokens are declared in `app/globals.css:3-80`; the drawer uses the former three at `:107-113`. Its 220ms drawer/scrim transitions and reduced-motion override agree with the contract (`:107,112,767-769`; `DESIGN.md:103,171-179`).
- Native 831px and 390px captures show readable destination labels, a coherent navy/blue hierarchy, a restrained translucent scrim, and the active Dashboard state. The inspected DOM-metric record supports no root-level horizontal overflow at both requested widths and a viewport-filling main shell.
- All nine route captures are present, fresh, and preserve the menu affordance and calm professional visual language. They were inspected for coverage, not used as responsive raster proof because of the known compositor artifact.

## Blockers before approval

1. [product] Replace the raw drawer spacing/geometry values at `app/globals.css:121-129` with documented design tokens and recapture/review the affected drawer states.
2. [evidence] Provide the changed-file list/full diff and a capture-specific raw DOM-metrics artifact if the next review must certify change provenance and browser measurements rather than the current snapshot only.
