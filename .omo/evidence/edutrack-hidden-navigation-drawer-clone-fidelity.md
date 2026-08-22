# EduTrack Hidden Navigation Drawer — Clone-Fidelity Review

## Recommendation

**REQUEST_CHANGES** (`REVISE`)

The drawer is a live, reusable React/DOM implementation with a credible layout and accessible text labels; it is not a screenshot or background-image substitute. Approval is blocked by a changed-CSS token violation and by invalid final visual evidence.

## Inspected artifacts

- Reference: `/Users/javk/.codex/attachments/d0a77594-c5c4-4ee0-92ee-068034c16ef7/image-1.png`
- Design contract: `DESIGN.md:4-40`, `DESIGN.md:70-104`, `DESIGN.md:167-198`
- Implementation: `app/components/AppShell.tsx:18-143`; `app/globals.css:3-85`, `app/globals.css:106-152`, `app/globals.css:623-769`; `app/lib/demoData.ts:66-76`
- Final evidence: `.omo/evidence/visual-qa-nav-drawer-final/metrics.md`; `02-desktop-open.jpg`; `05-tablet-831-drawer.jpg`; `08-phone-390-drawer.jpg`; all nine `pages/*.jpg` captures.

## Findings

### CRITICAL

None. The drawer is real DOM: `AppShell` renders an `aside`, `nav`, semantic buttons, scrim, and `main` (`app/components/AppShell.tsx:68-143`). The navigation reuses `navItems.map` and labels every route in visible text (`:89-103`), so this is not a raster or image-backed fake.

### HIGH

1. [product] **The changed drawer CSS bypasses the stated token system.** `DESIGN.md:74-85` says all spacing derives from the named 4px tokens, and the App Shell specification says to use `--space-4` through `--space-6` (`DESIGN.md:97-104`). The drawer instead introduces raw, non-token geometry: `7px` radius and `3px` shadow offset at `app/globals.css:116`; `1px` label offset at `:118`; `2px` nav gap at `:122`; and `10px`, `30px`, `8px`, and `2px` user-panel values at `:128-132`. These values are neither semantic CSS tokens nor all valid multiples of the declared base unit. This fails the requested token-driven, no-ad-hoc-CSS criterion.

2. [evidence] **The final visual packet predates the current stylesheet.** `app/globals.css` is modified at `2026-08-20 23:03:01`; every final image was captured from `22:55:21` through `22:56:32` (including `02-desktop-open.jpg`, `05-tablet-831-drawer.jpg`, `08-phone-390-drawer.jpg`, and all nine route images). The later `metrics.md` cannot make those screenshots current-source captures. The packet therefore cannot prove present visual fidelity.

### MEDIUM

1. [evidence] **Desktop visual coverage is malformed, independently of the allowed tablet/phone compositor caveat.** `02-desktop-open.jpg` and all nine `pages/*.jpg` files are 1480px wide but visibly render the application in only the left portion of the frame, leaving the remaining right side blank. Because the stated exception covers tablet and phone full-frame artifacts, these desktop frames do not establish full-width desktop composition or visual fidelity to the reference.

2. [product] **The implemented navy and active-blue tokens visibly drift from the reference palette.** The reference declares navy `#0D1B2A` and action blue `#1E3A8A`; the new system uses `--navy-rail: #0d2b4e` and `--accent-primary: #1e5aa8` at `app/globals.css:18,12`. The drawer’s rail and selected item use those values at `:107,126`, so the rendered drawer is lighter/bluer than the documented Calm Professional target.

### LOW

None.

## Verified, retain

- The drawer is hidden by default and is a fixed overlay rather than a resized screenshot (`app/components/AppShell.tsx:19,72-76`; `app/globals.css:107-113`).
- The source closes on navigation, close button, scrim click, and Escape; it restores trigger focus, makes the main region inert, and constrains Tab within the drawer (`app/components/AppShell.tsx:23-64,83-117`).
- The supplied native drawer clips show readable text for Dashboard, Students, Screening, Curriculum, Lessons, Reviews, Reports, Content, Administration, and Settings. `metrics.md:6-10` also reports 304px drawers, no body overflow at 831px/390px, and the tested keyboard sequence. The known tablet/phone blank-canvas artifact was not treated as a product defect.

## Blockers before approval

1. Bring drawer spacing and geometry under declared semantic design tokens, then provide the changed CSS diff.
2. Re-capture the complete desktop closed/open and nine-route coverage after the final `app/globals.css` edit using a fully composited desktop capture method; retain refreshed tablet/phone native drawer clips and width/keyboard metrics.
3. Align the active navigation palette to the supplied Calm Professional reference, or explicitly revise the reference contract before asking for clone-fidelity approval.
