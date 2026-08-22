# EduTrack Calm Professional Drawer — Clone-Fidelity Review

**Verdict:** REVISE (`REQUEST_CHANGES`)

## Scope and artifacts inspected

- Contract: `DESIGN.md`.
- Live implementation: `app/page.tsx`, `app/components/AppShell.tsx`, `app/lib/demoData.ts`, and `app/globals.css`.
- Supplied reference: `.omo/evidence/visual-qa-nav-drawer-final/reference-calm-professional.png`.
- QA artifacts: the matching desktop closed/open/transition captures, native tablet/phone drawer clips, `comparison.md`, and `metrics.md` in `.omo/evidence/visual-qa-nav-drawer-final/`.

The implementation source was modified at `2026-08-20T23:25:21+08:00`; the supplied captures were produced at `23:26:17–23:26:40+08:00`. They are newer than the current drawer source, but evidence freshness does not remedy malformed frames.

## Verified, keep

- This is live DOM, not a bitmap substitute. `Home` mounts `AppShell` around the routed views (`app/page.tsx:18-64`), and `AppShell` renders an `aside`, a scrim button, and mapped, clickable navigation buttons (`app/components/AppShell.tsx:68-142`). There is no reference image, canvas, or CSS background image in the rendered app path.
- The required reference colors are real tokens: `--navy-rail: #0d1b2a` and `--accent-primary: #1e3a8a` (`app/globals.css:12-19`), also recorded in the design contract (`DESIGN.md:27,33`). The drawer and active item consume those tokens (`app/globals.css:128,147`).
- Drawer geometry is token-driven: width, z-indexes, offscreen position, spacing, and duration are named tokens (`app/globals.css:56-87`) and are consumed by the drawer/scrim rules (`app/globals.css:128-150`).
- Motion is appropriately composited: the rail transitions `transform` and the scrim transitions `opacity` over the declared drawer duration (`app/globals.css:128-134`); reduced motion disables transitions (`app/globals.css:788-790`).
- The supplied native tablet and phone drawer clips are fully composited and show all labels without clipping. The live code also preserves keyboard operation and accessible modal behavior: inert background, Escape, focus wrap, focus restoration, and button labels (`app/components/AppShell.tsx:23-66,71-117`).

## Findings

### CRITICAL

None.

### HIGH

1. **Reference navigation content is not faithfully cloned.** The reference’s ninth primary item is `Communication`; the live navigation renders `Content` instead (`app/lib/demoData.ts:66-76`), routed to an unrelated Content-library view (`app/page.tsx:63`). It also changes the corresponding icon/category. This is a visible copy and hierarchy mismatch in the component under review, not a rasterization variance.

   **Required fix:** render the target’s `Communication` label, icon, and corresponding destination in this slot, or explicitly obtain acceptance for the product-level deviation and update the reference-comparison contract.

2. **The desktop “matched” evidence cannot validate visual fidelity.** `02-desktop-open.jpg` and `09-desktop-drawer-transition.jpg` are nominally `1480×832`, but direct inspection shows the composited UI only in the upper-left approximately half-frame with the remaining canvas blank white. The target is also `1448×1086`, so there is no same-dimension settled-state comparison or retained image-diff output. `comparison.md` itself acknowledges the blank-canvas compositor issue. This makes the claimed desktop open and motion fidelity unreviewable.

   **Required fix:** recapture desktop closed, settled-open, and mid-transition states as fully composited PNGs at one documented matching viewport/scale; preserve an image-diff JSON for each settled reference comparison. Do not call the captures matched while they contain unused blank canvas.

### MEDIUM

None.

### LOW

None.

## Recommendation

`REQUEST_CHANGES` / **REVISE**. No critical faked-UI, color-token, motion, tokenized-drawer-geometry, or mobile-label defect was found. Approval is blocked by the one visible target-content mismatch and by inadequate desktop evidence for a clone-fidelity claim.
