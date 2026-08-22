# Dashboard timezone clone-fidelity review

**Recommendation: REQUEST_CHANGES**

## Scope and provenance

Requested revision: `461a7f1ceb014a47abc4da541cdeb5cdde311dbc`.

The supplied workspace is not a Git worktree: `/Users/javk/projects/tuition360/.git` is absent and each `git -C /Users/javk/projects/tuition360 ...` lookup fails with `fatal: not a git repository`. Therefore I could not inspect the requested revision, its full diff, or verify that the on-disk source is that revision. The findings below are against the current on-disk files only.

## Verified behavior on the current on-disk build

- The four dashboard summary cards are live semantic `button` elements rendered by `Metric` in `app/components/DashboardView.tsx:80`; browser checks confirmed their destinations: Students, Communication Assessment, Lesson 1: Baseline Communication, and Reviews.
- Singapore is the session default in `app/page.tsx:23` and `app/lib/timezone.ts:1-5`. Selecting Sydney changed the dashboard to Friday, 21 August 2026 and `GMT+10 Sydney` in the real browser.
- The navigation drawer remains present and hidden by default: `AppShell` starts with `useState(false)` (`app/components/AppShell.tsx:16`), exposes its labels on open (`:70-86`), and its off-screen/pointer-disabled styling is at `app/globals.css:128-129`.
- No screenshot or `background-image` substitute was found in the reviewed dashboard, administration, shell, timezone, or CSS sources; the surface is live React DOM. `npm test` passed (build plus 3 rendered-HTML tests).

## Findings

### CRITICAL

1. **Exact-revision and diff provenance cannot be verified.** The requested commit is unavailable because this workspace has no Git metadata. This prevents confirmation that the reviewed source, QA evidence, and claimed changes belong to `461a7f1ceb014a47abc4da541cdeb5cdde311dbc`.

   **Blocker:** provide the Git worktree/object database (or an authenticated full-diff/source export for that exact commit) and fresh evidence tied to it.

### HIGH

1. **The feature styling bypasses the declared token system with one-off pixel values.** `DESIGN.md` requires spacing/type to trace to tokens, but the summary-card implementation hardcodes `12px`, `96px`, `16px`, `1px`, `6px`, `-1px`, `2px`, `26px`, and `6px` in `app/globals.css:205-213`. The timezone control also directly uses a `130px` grid column, `12px` gap, and other raw values at `app/globals.css:634-640`.

   **Blocker:** replace those values with named design tokens (adding size/type/motion tokens to `DESIGN.md` first where needed).

2. **The supplied tablet visual evidence is defective.** `visual-qa-dashboard-timezone/dashboard-tablet.jpg` repeats the bottom legend and attention queue after a large blank region. I reproduced the same duplication with a full-page browser capture; it is a capture-compositor problem, not proof that the responsive screen is correct. Thus the required tablet visual-fidelity evidence is not valid.

   **Blocker:** recapture the complete tablet surface using a method that correctly handles the app's internal scroll container, then inspect the new image at its stated viewport.

### MEDIUM

1. **The UI falsely reports persistence.** `AdminView` displays `Saved locally` at `app/components/AdminView.tsx:5`, but the selected timezone only exists in React state (`app/page.tsx:23`) and resets to `GMT+8 Singapore` after a browser reload. There is no persistence implementation in the reviewed source.

   **Blocker:** either persist the configured timezone locally or remove/change the persistence status so it accurately describes session-only behavior.

### LOW

No additional low-severity findings.

## Evidence inspected

- `DESIGN.md`
- `app/page.tsx`, `app/components/DashboardView.tsx`, `app/components/AdminView.tsx`, `app/components/AppShell.tsx`, `app/lib/timezone.ts`, `app/globals.css`, and `tests/rendered-html.test.mjs`
- `.omo/evidence/visual-qa-dashboard-timezone/{source-manifest.md,metrics.md,browser-observations.md,dashboard-desktop.jpg,administration-desktop.jpg,dashboard-tablet.jpg,dashboard-sydney.jpg}`
- Fresh local production-browser checks of all four card routes, initial Singapore state, Sydney state, drawer closed/open semantics, tablet overflow, and reload behavior
- `npm test` (pass: build and 3 tests)

## Required blockers before approval

1. Supply verifiable source/diff for commit `461a7f1ceb014a47abc4da541cdeb5cdde311dbc`.
2. Tokenize the feature's raw styling values.
3. Replace the malformed tablet screenshot with valid responsive visual evidence.
4. Make the “Saved locally” timezone claim true, or correct the claim.
