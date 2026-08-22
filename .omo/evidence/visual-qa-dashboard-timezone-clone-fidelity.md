# Clone fidelity review — visual-qa-dashboard-timezone

## Recommendation

**REQUEST_CHANGES**

I independently verified the bare-repository `HEAD` with the requested command. It returned `0d6218c0a8f99f9d853e96c17f0e8e56d1ff07cb`.

The feature is a real React/DOM implementation and its code trace satisfies the requested dashboard, timezone, drawer, and focused-test behavior. It does **not** meet the rigorous clone/design-system fidelity gate: shared styles still bypass declared tokens extensively, and the supplied rendered captures do not show a full-width dashboard comparable with the reference.

## Findings

### CRITICAL

None.

No pasted screenshot, image element, canvas rendering, data URI, or CSS `background-image` substitutes for the dashboard. The summary cards are native buttons rendered by `Metric` at `app/components/DashboardView.tsx:80-81`; `Button`, `Panel`, and `Icon` are reused live primitives in `app/components/ui.tsx:11-64`.

### HIGH

1. **The stylesheet is not rigorously token-driven.** `:root` declares design tokens, and the final revision tokenizes several shared rules, but many shared/feature rules retain one-off literals rather than using the declared token system. Representative examples include `app/globals.css:221-227` (`1.3`, `4px`, `8px`, `20px`, `12px`), `:245-246` (row padding/gap/height/border), `:280` (status-pill dimensions/type), `:286-304` (filter/form/table dimensions and 120ms transition), and `:631-675` (administration and shared component dimensions). This is pervasive across the live design surface, not an isolated acceptable exception. The focus metric and timezone rules do consume feature tokens (`:230-237`, `:660-666`), but that does not make the shared system token-driven.

2. **The supplied visual evidence does not establish fidelity to the Calm Professional reference.** Direct image inspection confirms that all four alleged viewport captures place visible non-background UI only in the left half of the JPEG: desktop dashboard `x=0..723` of `1480px`, Sydney `0..717/1480`, Administration `0..738/1480`, and tablet `0..437/894`. The remainder is the page background. This is visibly unlike a full-width dashboard viewport and is not comparable, region-for-region, to the 1448×1086 Calm Professional reference board. `app/globals.css:151,183,197-198` contains no intentional half-width shell constraint, so the artifact discrepancy is unexplained. Valid JPEG signatures and post-commit timestamps do not prove a visually valid viewport capture.

### MEDIUM

None.

The focused regression test is correctly rendered-output based, not source-text based: `tests/rendered-html.test.mjs:58-67` fetches the built worker response and asserts its HTML. It does not substitute `readFile`/source regex checks for the dashboard/timezone assertions.

### LOW

None.

## Verified passes

- **Provenance and final checks:** the specified bare Git command resolves to the requested SHA. The exact revision diff changes only `DESIGN.md`, `app/globals.css`, and `tests/rendered-html.test.mjs`; supplied build, typecheck, lint, and test logs are raw successful outputs and postdate the revision.
- **Four semantic card destinations:** `DashboardView.tsx:20-23` renders four native button cards that dispatch `students`, `screening`, `lessons`, and `reviews`; `app/page.tsx:57-64` routes those values to their corresponding live views.
- **Singapore timezone contract:** `app/lib/timezone.ts:1-6` supplies Singapore/UTC/Tokyo/Sydney options; `:19-27` defaults absent or invalid state (and SSR) to `Asia/Singapore`; `:35-38` persists to `localStorage` and emits the subscription event; `:44-50` formats date output with the selected IANA timezone. `AdminView.tsx:5` uses a labelled native `<select>` that accepts only validated options. The Sydney capture text is consistent with the code path, but is not treated as sole proof.
- **Hidden-by-default labelled drawer:** `AppShell.tsx:19` initializes closed; `:71-76` provides the labelled `aside`; `:121-130` provides the labelled, stateful control. `app/globals.css:152-158` applies the tokenized off-canvas transform/backdrop. This is live accessible DOM, not an image.
- **Artifact file integrity:** `reference-dashboard-theme.png` is a 1448×1086 PNG. `dashboard-desktop.jpg`, `dashboard-tablet.jpg`, `dashboard-sydney.jpg`, and `administration-desktop.jpg` are genuine JFIF JPEGs with matching `.jpg` extensions. Their timestamps are after the commit; the tablet has no duplicated compositor frame.

## Blockers before approval

1. Replace the remaining raw shared and feature layout, spacing, type, radius, border, and motion literals with declared tokens (and document any required new tokens in `DESIGN.md`). The cited rules must be included; tokenizing only the latest three selectors is insufficient.
2. Recapture full-width, same-viewport rendered states for the dashboard and Administration (plus the required tablet state), then compare them directly with a defined corresponding reference viewport/state. The new artifacts must not leave roughly half of the image as unoccupied page background.

## Evidence inspected

- Exact bare-repo provenance command, `git status`, complete `0d6218c^..0d6218c` diff, relevant ancestor chain, and exact-revision source in `DESIGN.md`, `app/page.tsx`, `app/lib/timezone.ts`, `app/components/{DashboardView,AdminView,AppShell,ui}.tsx`, `app/globals.css`, and `tests/rendered-html.test.mjs`.
- `.omo/evidence/visual-qa-dashboard-timezone/{reference-dashboard-theme.png,dashboard-desktop.jpg,dashboard-tablet.jpg,dashboard-sydney.jpg,administration-desktop.jpg,source-manifest.md,browser-observations.md,comparison.md,metrics.md,git-provenance.md,build.log,typecheck.log,lint.log,tests.log}`.
- File signatures, dimensions, timestamps, direct visual inspection, and an independent pixel-boundary check of each JPEG.

## Notepad

No separate notepad path was supplied or found; no prior report or success claim was used as proof.
