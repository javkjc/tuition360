# Reference comparison

- Target artifact: `reference-calm-professional.png` (the supplied Calm Professional reference).
- Matched desktop viewport: effective `1376x774`.
- Closed comparison: `01-desktop-closed.jpg` verifies the shell keeps the reference's white workspace and compact top bar while the navigation remains hidden.
- Open comparison: `02-desktop-open.jpg` verifies the reference's `#0D1B2A` navy rail, `#1E3A8A` active state, white labels, and restrained scrim.
- Native desktop drawer comparison: `10-desktop-drawer.jpg` isolates the full-height drawer at the matched desktop viewport without compositor canvas.
- Navigation label comparison: the reference's `Communication` destination is preserved in the drawer while the existing `content` route remains unchanged.
- Transition comparison: `09-desktop-drawer-transition.jpg` and native clip `11-desktop-drawer-transition.jpg` capture the same desktop shell during the drawer's transform-only opening motion.
- Responsive continuation: `05-tablet-831-drawer.jpg` and `08-phone-390-drawer.jpg` verify the same reference palette and labeled hierarchy at smaller widths; `metrics.md` records no horizontal overflow.
- The browser compositor adds blank canvas to some full-frame captures; native drawer clips and live DOM metrics are the authoritative responsive evidence.
- Frozen source and raw observation records: `source-manifest.md` and `browser-observations.md`.
