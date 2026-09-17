> **N1 update (new-product-development-phase session)**: the UI-wiring gap
> this document flagged in §2/§3 — `APPLICATION_DISPLAY_NAME` existing as a
> `wrangler.jsonc` var but not being read anywhere in `app/**` — has been
> closed. `app/lib/config/centre.ts` is now the single source of truth for
> centre display/short name in the UI (`getCentreDisplayName()` /
> `getCentreShortName()`), read via the same build-time `process.env`
> pattern as `app/lib/runtime/mode.ts` (wired in `vite.config.ts`). The
> hard-coded `"Tuition360"` brand strings in `AppShell.tsx`,
> `ParentReportView.tsx`, `access-denied/page.tsx`, and `layout.tsx` now call
> this module instead. No `wrangler*.jsonc` file, binding, or default value
> was changed — this closes the code-reading gap only. The Administration
> page (`AdminView.tsx`) gained a read-only "Centre" panel (display name,
> short name, mode) and a "Setup readiness" panel derived from live domain
> state (published curriculum, staff, students, published assessment
> content) — no new persisted state. See `tests/centre-config.test.mjs` for
> regression coverage.

# Tuition360 — variability audit, hard-coded assumption audit, and configuration boundary

This document answers three related questions for anyone evaluating
Tuition360 for a second centre: what already varies by centre, what's
hard-coded on purpose, and what changes (code vs. config vs. discovery)
when a new centre adopts the product.

**Scope note**: per this session's standing constraints, nothing in
access-control, scoping, or auth-adjacent code was touched, even where it
looks centre-variable (most notably teacher row-scope — see
`docs/product/DECISIONS.md`). Only cosmetic/data fixes of the same class as
an earlier documented "R1 demo-polish" session (sample names, demo labels,
fixed dates in fixtures) were in scope for actual changes.

## 1. Implementation variability audit

For every item likely to vary by centre, classified as one of:

- **A. ALREADY CONFIGURABLE** — a `vars`/env value, no code change
- **B. DATA/CONTENT CONFIGURATION** — seed/admin-entered rows, no code change
- **C. SMALL CODE CONFIGURATION** — a small, bounded code change (e.g. a new
  constant, not new architecture)
- **D. CURRENTLY HARD-CODED PRODUCT POLICY** — a genuine invariant, not
  meant to vary
- **E. NEEDS CLIENT DISCOVERY BEFORE CHANGE** — depends on an answer only a
  real centre can give

| Item | Classification | Evidence |
|---|---|---|
| Centre/application display name, short name | A | `wrangler.jsonc` `vars.APPLICATION_DISPLAY_NAME` / `APPLICATION_SHORT_NAME` (currently `"Tuition360"` / `"Tuition"`) |
| Application hostname, Access team domain/audience, account ID | A | `wrangler.jsonc` `vars` — templated as `REPLACE_WITH_*` in the production block; deployment-time, not code |
| Staff names, initials, roles (which people) | B | `app/data/seed.ts` — demo fixture rows; in production these are real staff records created through the admin surface, not hard-coded |
| Staff role set (`administrator` / `teacher`) | D | `StaffRole` type (`app/lib/domain/types.ts`) is a closed union; adding a third role is a schema/domain-type change, not configuration |
| Application permission keys and default role grants | C | `worker/integration/access-control/application-manifest.ts` — a bounded, reviewable file; changing what `TEACHER`/`CENTRE_ADMIN` can do by default is a small, explicit code change, not a UI toggle |
| Teacher access scope (assignment-only vs. centre-wide) | **E** (currently D, frozen) | Documented open product decision — `docs/product/DECISIONS.md` / `docs/product/RISKS.md`; must not be changed speculatively; requires discovery with the centre and then a real authorization-logic change, explicitly out of scope this session |
| Curriculum catalogue (definitions, versions, lesson templates) | B | `CurriculumDefinition`/`CurriculumVersion`/`LessonTemplate` rows — authored through the curriculum admin flow (`worker/curriculum-api.ts`), not hard-coded structure |
| Assessment/rubric definitions and tier thresholds | B | `AssessmentDefinition`/`RubricVersion`/`TierThreshold` rows — content, validated for completeness (one finite threshold per known tier) but not fixed content |
| Number of placement tiers (`tier_a`/`tier_b`/`tier_c`) | D | `PlacementTier` type is a closed 3-value union (`app/lib/domain/types.ts`) — changing the *number* of tiers is a domain-type/schema change, not configuration |
| Review structure (mid/final, due-lesson number) | B (due-lesson number) / D (the two-review shape itself) | `midReviewLessonNumber` is per curriculum version (data); that there are exactly `mid_review` and `final_review` kinds is a closed `ReviewKind` union (code) |
| Report share expiry (currently a fixed 30 days) | C | Expiry is currently a fixed rule described in `docs/DOMAIN_INVARIANTS.md`/`docs/API_PERMISSIONS.md`/`docs/RELEASE_RC1.md` ("mandatory 30-day expiry"); no `vars`-level override exists today — making it per-centre configurable is a small, bounded code change (one constant → one config read), not currently done |
| Terminology shown to users (e.g. "Curriculum" vs. another word a centre prefers) | D | UI copy is directly authored in component files; no i18n/label-override layer exists — relabeling is a real (if mechanical) code change across multiple files, not a config flag |
| Demo vs. production mode selection | A | `TUITION360_MODE` env var (`docs/PORTFOLIO_MODE.md`, `.env.example`) |
| Screening criteria weighting | B | Per `AssessmentVersion`/`AssessmentCriterion` — data, authored content |

**What this deliberately does not do**: this audit does not propose making
teacher-scoping, tier count, or role set configurable. Those are genuine
product-policy questions (some open, some settled) — see §7 below for the
line between "configuration" and "a real decision/code change."

## 2. Hard-coded assumption audit

Searched: `app/data/seed.ts` (demo fixtures), UI component brand strings,
`wrangler*.jsonc`, worker error messages, docs. Findings, classified as
legitimate demo fixture, legitimate product constant, or a leak that should
be configuration:

| Found | Where | Classification | Action taken this session |
|---|---|---|---|
| "Portfolio Learning Studio" (demo school name), "Demo Administrator" / "Demo Teacher" / "Demo Reviewer" / "Invited Teacher" staff names, `*.invalid` guardian emails, non-routable `+65 0000 000x` phone numbers, student names (Jules Arden, Mira Sol, etc.) | `app/data/seed.ts` | Legitimate, already-sanitized demo fixture content — clearly synthetic, uses reserved `.invalid` TLD emails and non-routable phone numbers per `docs/PORTFOLIO_MODE.md`'s own stated guarantee | None needed — already correct |
| "Tuition360 Placement Rubric" (a rubric definition's demo *name*) | `app/data/seed.ts` | Legitimate demo content — a plausible name for a rubric, not a leaked internal value | None needed |
| Report-share demo dates computed via `daysFromSeedNow(...)` (relative to when the demo boots) | `app/data/seed.ts` | Already fixed in an earlier session — the RC1 known-debt register records this was previously a hard-coded fixed 2026 calendar date (which would eventually make every demo share read as permanently expired) and was corrected to a relative offset; confirmed still relative in this session's read of the file | None needed — already correct |
| `APPLICATION_HOSTNAME`, `CLOUDFLARE_ACCOUNT_ID`, and a real staging D1 `database_id` for the `staging` environment block | `wrangler.jsonc` | Deployment/infrastructure configuration, not application/product hard-coding — explicitly out of scope to modify this session (Worker/Access/deployment architecture is a hard constraint) | None — left untouched; noted here for completeness, not treated as a "leak" to fix |
| "Tuition360" in error messages (e.g. `"Tuition360 persisted payload is invalid"`) | `worker/repositories/d1-edutrack-repository.ts`, `worker/domain-validation.ts` | Legitimate product constant — these are internal log/error strings identifying which system raised the error, not centre-facing branding that would need to vary | None needed |
| "Tuition360" brand mark in `AppShell.tsx`, `ParentReportView.tsx`, `access-denied/page.tsx`, page `<title>` | UI components | Currently a hard-coded product name, not read from `APPLICATION_DISPLAY_NAME` — this is the one real candidate for "should be centre-configurable branding" found by this audit, but changing it touches multiple UI component files, which is beyond a cosmetic/data-only fix; recorded as **classification C** in §1 for a future, explicitly-scoped session, not changed here | None — flagged, not fixed (see note below) |

**No unsafe or leaking hard-coded value** (real name, real email, real
credential, internal machine path) was found in application source or demo
data. The one item flagged above (product name not sourced from
`APPLICATION_DISPLAY_NAME` in the UI) is a genuine small-code-configuration
candidate, but wiring the UI to read that variable touches several
component files and a build-time plumbing decision — outside the
"sample names, demo labels, fixed dates in fixtures" scope this session
was authorized to actually change. It is recorded here rather than
silently fixed, so a future session can scope it properly.

## 3. Configuration boundary — "what changes when a second centre adopts Tuition360?"

### NO CODE CHANGE
- Cloudflare account, D1 database, Access team/application/audience values
  (`wrangler.jsonc` `vars`, already templated as `REPLACE_WITH_*`)
- Staff accounts, their roles (`administrator`/`teacher`), and their
  centre-specific permissions within the two default application roles
- All curriculum content: definitions, versions, lesson templates
- All assessment/rubric content: definitions, versions, criteria, tier
  thresholds
- Student/guardian records
- Every screening, enrolment, lesson, review, and report the centre
  generates through normal use

### CONFIGURATION / CONTENT
- `APPLICATION_DISPLAY_NAME` / `APPLICATION_SHORT_NAME` (env vars — though
  see the UI-wiring gap noted in §2; today these vars exist but the UI
  brand strings don't yet read them)
- The full curriculum/assessment/rubric catalogue (data, but centre-owned
  and centre-authored — see Data onboarding readiness,
  `docs/implementation/ONBOARDING_PLAYBOOK.md`)

### DISCOVERY DECISION (needs a real answer from the centre before anything is built or configured)
- Whether teachers should be scoped to only their assigned students
  (currently centre-wide by permission — an open product decision, not
  something a config flag currently controls)
- Report-share expiry period, if a centre wants something other than the
  current fixed 30 days
- Whether the centre's review/tier structure genuinely fits the existing
  3-tier / 2-review-kind model, or needs a real domain change

### CODE CHANGE (small, bounded, and explicitly scoped — never done speculatively)
- Making report-share expiry a per-centre configurable value (currently a
  fixed constant)
- Wiring UI brand strings to `APPLICATION_DISPLAY_NAME` instead of the
  literal "Tuition360" string
- Changing the number of placement tiers, review kinds, or staff roles
  (closed unions — genuine domain-model changes, not configuration, and
  each would need its own discovery + review, not a quick patch)
- Changing teacher row-scope authorization, once the discovery decision
  above is actually made — this is explicitly **not** something to
  implement speculatively; see the hard constraint in
  `docs/product/DECISIONS.md`
