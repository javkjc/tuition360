# Gate review: dashboard cards and timezone

- recommendation: APPROVE
- revision: `0d6218c0a8f99f9d853e96c17f0e8e56d1ff07cb`
- goalId: `visual-qa-dashboard-timezone`
- blockers: none

## Original intent

Ship and verify a Calm Professional dashboard revision with four semantic metric-card destinations; a Singapore-default timezone setting with supported options, deterministic date updates, and local-storage reload persistence; shared and feature-level styling tokens; the existing labelled navigation drawer hidden by default; and a focused regression test that checks rendered output rather than source text.

## Desired outcome

Users can activate each dashboard metric to reach its intended workspace, change timezone from Administration and see the dashboard date/label update across reloads, retain the reference design language, and use a labelled drawer that begins closed. Automated evidence must exercise the built render seam, and all final quality gates must pass at the exact requested revision.

## User outcome review

- PASS `SC-1-provenance`: the exact required bare-repository command returned `0d6218c0a8f99f9d853e96c17f0e8e56d1ff07cb`; `git-provenance.md` records the same command and SHA.
- PASS `SC-2-metric-destinations`: `DashboardView.tsx` renders four native `button` cards with distinct accessible labels and callbacks to `students`, `screening`, `lessons`, and `reviews`; `page.tsx` routes those keys to Students, Screening, Lessons, and Reviews views. `browser-observations.md` records successful activation of all four and the resulting workspace/headings.
- PASS `SC-3-timezone-contract`: `timezone.ts` defines Singapore, UTC, Tokyo, and Sydney; SSR and missing/invalid local storage default to Singapore; formatting uses `Intl.DateTimeFormat`; saving writes `edutrack-timezone` and dispatches the subscription event. `AdminView.tsx` supplies a labelled native select. Fresh observations record the Singapore default/options, Sydney date update to Friday, 21 August 2026 / GMT+10 Sydney, and persistence after reload. The Singapore and Sydney screenshots visibly agree.
- PASS `SC-4-tokenization`: feature rules use declared metric-card and definition-row tokens for sizing, offsets, borders, spacing, typography, and motion. Revision `0d6218c` additionally converts shared shell, topbar, button, and panel literals to declared shared tokens. `DESIGN.md` documents both feature and shared token contracts.
- PASS `SC-5-hidden-labelled-drawer`: `AppShell.tsx` initializes `isNavigationOpen` to false, labels the aside `Staff navigation`, labels/links the toggle through `aria-label`, `aria-expanded`, and `aria-controls`, removes closed controls from tab order, and manages inert background, focus, Escape, backdrop, and route-close behavior. CSS keeps the drawer translated off-canvas and pointer-disabled unless `.is-open`. All reviewed final screenshots show the closed initial state.
- PASS `SC-6-rendered-regression`: `tests/rendered-html.test.mjs` imports the built worker, calls `worker.fetch`, consumes the response HTML, and asserts all four card labels plus Singapore output. It no longer reads feature source files or matches callback/hook/constant source strings. A clean archive reproduction of the exact commit passed all four tests.
- PASS `SC-7-final-gates-and-visual-evidence`: clean-archive build, tests, `tsc --noEmit --incremental false`, and lint all exited 0. Supplied raw logs agree. `file` identifies the reference as PNG and all captures as JPEG despite `.jpg` extensions. All five image hashes are distinct. Visual inspection confirms no duplicate tablet compositor frame and no visible drawer.

## Direct remove-ai-slops and programming pass

The cumulative feature diff and final polish diff were inspected directly. Production changes are typed and direct, reuse native `button`, `select`, `Intl.DateTimeFormat`, `localStorage`, and `useSyncExternalStore`, and add no speculative abstraction, pass-through wrapper, broad/swallowed error, dead branch, redundant parsing/normalization, duplicated route model, or scope drift. The focused test is compact and output-based; it is not deletion-only, removal-only, tautological, prose-pinning, source-text matching, or implementation-mirroring. It asserts stable rendered accessibility/output contracts rather than internal callback syntax. No excessive fixture/test machinery or unnecessary production extraction was added.

Maintenance NOTE: `app/globals.css` is oversized under the generic remove-ai-slops guideline, and some pre-existing tests still inspect source text. Neither is introduced by or contradicts a stated success criterion for this revision. The feature-focused regression itself uses the required rendered seam.

No standalone current-revision code-review report explicitly repeats the programming and full overfit/slop matrix. The prior gate report at this path covered those perspectives but was bound to stale revision `554e043`; it was not reused as proof. This independent pass supplies current-revision coverage, so the missing standalone report is not a blocker.

## Checked artifact paths

- `/private/tmp/tuition360-site-git.git` with work tree `/Users/javk/projects/tuition360`
- `/Users/javk/projects/tuition360/DESIGN.md`
- `/Users/javk/projects/tuition360/app/components/AppShell.tsx`
- `/Users/javk/projects/tuition360/app/components/AdminView.tsx`
- `/Users/javk/projects/tuition360/app/components/DashboardView.tsx`
- `/Users/javk/projects/tuition360/app/globals.css`
- `/Users/javk/projects/tuition360/app/lib/timezone.ts`
- `/Users/javk/projects/tuition360/app/page.tsx`
- `/Users/javk/projects/tuition360/tests/rendered-html.test.mjs`
- `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-dashboard-timezone/` (all Markdown, log, JPEG, and PNG artifacts)
- clean temporary archive of revision `0d6218c0a8f99f9d853e96c17f0e8e56d1ff07cb` used for independent build/test/typecheck/lint reproduction

## Exact evidence gaps

- No standalone current-revision code-review report or separately named manual-QA matrix/notepad was supplied. `browser-observations.md` and `metrics.md` form the manual QA record, while this gate supplies the required direct programming/slop review. No stated criterion requires separate filenames.
- Automated coverage proves server-rendered semantic labels/default timezone but does not automate card clicks, timezone selection, or reload. Those interactions are supported by current source flow plus the fresh browser observation record and screenshots. The stated focused-test criterion requires rendered-output rather than source-text assertions, which is satisfied.
- The screenshot files do not embed the Git SHA in image metadata. Recapture provenance is therefore established by the supplied evidence record and consistency with exact-revision source, not cryptographically bound to pixels. No stated criterion requires embedded metadata.
