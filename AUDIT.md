# EduTrack Gap-Analysis Audit — historical snapshot

This is a pre-retrofit audit artifact. For the current canonical Tuition360
architecture, mode boundaries, and production readiness status, see the docs/
directory and README.md.

**Date**: 2026-08-22
**Scope**: Full product-scope compliance review per agreed end-to-end specification.
**Method**: Static inspection of 100% of app source at HEAD (`git show`), config files, DESIGN.md, test sources; one successful `npm test` run (pre-drift tree).

> **Audit-basis caveat**: A parallel development session was committing and rewriting the working tree *during* this audit (files deleted/restored between reads; two commits landed mid-review). Runtime/browser verification of HEAD itself was therefore **BLOCKED** — building would have compiled drifting uncommitted code, not HEAD. All findings below are anchored to `git show 971889f:<file>` content and marked where material.

**Core question answered**: *Has EduTrack actually been built according to the agreed end-to-end product specification, and what remains before it can be considered functionally complete?*

---

## A. Executive Verdict

| Dimension | Completion |
|---|---|
| **Overall (agreed scope)** | **~24%** |
| UI completion | ~85% |
| Functional workflow completion | ~20% |
| Data / persistence completion | **~5%** (timezone preference in localStorage is the *only* durable state) |
| Production readiness | **~3%** |

**Classification: Prototype** (high-fidelity, interactive within a single session).

Why: Every screen exists and most render coherent per-student data. Three state machines genuinely work in-memory:

1. screening → tier → recommendation → publish,
2. parent decision → enrolment gate,
3. lesson completion → progress recompute.

But there is **no routing** (single `useState` view switch in `page.tsx`), **no persistence** (all product state dies on refresh while UI claims "Autosaved locally"), **no multi-curriculum data model**, and **versioning is labels without semantics**. The spec's own Functional-V1 definition requires routing + persistence + history integrity — none present.

---

## B. Scope Compliance Matrix

Legend: ✅ COMPLETE · 🟡 PARTIAL · 🔶 UI ONLY · ❌ NOT BUILT · ⛔ BLOCKED/NOT VERIFIABLE

| # | Requirement | Status | Evidence | Gap / Risk |
|---|---|---|---|---|
| §4 | Connected end-to-end journey | 🟡 | `page.tsx` handlers chain screening→decision→enrol→lesson in shared state | Mid/final review recording, completion, renewal flows don't exist; chain lost on refresh |
| §5 | Student records (min. fields) | 🟡 | `StudentRecord` has id/initial/dob/guardian email+phone/teacher/status/school; no excess PII | "Add student" dead; no edit; memory-only |
| §6 | Students list | 🟡 | Search by id/initial real (`StudentsView.tsx:9-16` useMemo); status filter real; click opens correct student | **No teacher/curriculum/stage/screening-status filters**; selection not deep-linkable; pagination fake |
| §7 | Student 360 | 🟡 | All 7 tabs render from the selected record; tabs switch correctly | Hardcoded meta: assessment date "19 Aug", start "1 Aug 2026"; Actions dropdown dead |
| §8 | Journey timeline | 🟡 | Renders `student.journey`; statuses shown | Re-screening **overwrites first 3 entries** (`handleScreeningComplete` uses `journey.slice(3)`); no drill-down; multi-curriculum narrative-only |
| §9 | Overview panels | 🟡 | Progress %/lesson counts derived from `lessons.length`; deltas derived via `getScoreDeltas` | Start date hardcoded; next-review naive (`progress >= 50`) |
| §10 | Dashboard derived data | 🟡 | Total students, awaiting-parent/screening counts derived; SG clock real | **Hardcoded**: screenings "23", lessons "76", pending reviews "15", today's lessons/reviews rows, donut legend; fixed "Good morning" |
| §11 | Screening workflow | 🟡 | 6-step wizard functional; weighted calc live; publish writes to record | NaN propagates (`Math.min(100,Math.max(0,Number("1e")))`→NaN); teacher override select dead; re-publish overwrites original scores |
| §12 | Assessment admin/config | 🔶 | Static option cards; ContentView static table incl. version-control rules as *text* | Zero CRUD; weights hardcoded `[0.3,0.25,0.2,0.25]` duplicated from displayed labels |
| §13 | Rubrics & scoring | 🟡 | Deterministic weighting + tier thresholds (70/40); `tests/integrity.test.mjs` covers programme contract | NaN edge; thresholds not configurable; boundary tests absent |
| §14 | Recommendation mapping | 🟡 | `getProgrammeForTier` deterministic — **fixed at HEAD** (was inverted before) | Override select non-functional, never recorded |
| §15 | Screening report content | 🟡 | Score/categories/tier from record or snapshot prop; recommendation from curriculum | Date hardcoded "20 Aug"; strengths/dev-areas/teacher-summary identical hardcoded text for all students; no print styles (`@media print`: 0 occurrences) |
| §16 | Parent report sharing | 🔶 | Share-record panel renders sent/viewed/expiry | All share metadata **hardcoded fiction**; copy link/resend/revoke/PDF download all dead |
| §17 | Parent view separation | 🟡 | Separate shell, no staff nav, scoped to passed student, notes excluded | Reachable only via staff simulation; no independent access concept |
| §18 | Parent decision | 🟡 | Accept/Discussion update correct student; buttons hidden after submit; journey/stage/activity update | In-session only; refresh resets to awaiting → re-decidable; no report-status check (superseded decidable) |
| §19 | Curriculum library | 🔶 | List + detail render from static `curriculumRows` | Search/filter/New/Edit-version/Create-new-version all dead; not editable |
| §20 | Curriculum detail | 🔶 | Sequence uses real titles sliced to length (fixed at HEAD) | Same generic sequence for all curricula; mid-review point hardcoded "After lesson 6" |
| §21 | Enrolment | 🟡 | Gated on parent acceptance ✓; resets progress; navigates to lessons | Mutates same student record; **no enrolment entity**, no version stored, no start/expected dates, no status enum (free-text stage strings), no Cancelled |
| §22 | Multiple curricula | ❌ | Data model: ONE curriculum/lesson-set/score-triple per student | K & J "histories" are hand-seeded prose; enrolling B overwrites A's live fields |
| §23 | Lesson management | 🟡 | Overview/objectives/planned/conducted/observation/take-home toggle present | Result read-only; Edit lesson dead |
| §24 | Planned vs conducted | 🟡 | Separate arrays; conducted editable (add/remove) and saved into record | Conducted "Add" inserts a fixed string; planned immutable template ✓ |
| §25 | Lesson results recording | 🔶 | Performance panel displays seeded result/"70 accuracy"/"Good" | **No input mechanism anywhere**; display-only fields masquerade as records |
| §26 | Complete lesson | 🟡 | Status advance + progress recompute + next unlock; **HEAD fixed duplicate activity entries** (dedupe by label) and demotion guard | Out-of-order completion allowed; repeat click rewrites entry (now idempotent-ish) |
| §27 | Take-home activities | 🔶 | Boolean toggle + static template ("Object Matching Exercise") | No title/steps/customisation/template library/history |
| §28 | Image handling | ❌ | Worker image-optimization scaffold only; R2 binding null | Nothing to verify |
| §29 | Mid review | 🔶 | Comparison chart reads real score fields | **No flow to conduct/record a review**; due rows static list w/ static dates; Save review dead |
| §30 | Final review | 🔶 | Scores displayed if seeded | No conduct flow; no prerequisite gating |
| §31 | Progress comparison | 🟡 | screening/mid/final from record; deltas calculated; nulls skipped in SVG segments | Assumes same rubric across all points (unverifiable until versioning exists) |
| §32 | Progress charts | 🟡 | SVG from real data, aria-label exposes values, updates per student | Correct ✓; trivially small surface |
| §33 | Curriculum completion | ❌ | Only implicit `progress === 100` display branch | No completion record/conclusion/completion-report generation |
| §34 | Renewal / next curriculum | ❌ | K's "next accepted" is seed fiction | No post-completion recommendation flow; no new-enrolment creation |
| §35 | Versioning (mandatory) | 🔶 | Version *labels* everywhere; Assessments tab narrates v1-lock; ContentView states rules as text | **No version entities or references.** Historical results reference nothing; rescreening overwrites originals. Fails versioning acceptance structurally |
| §36 | Version lifecycle | 🔶 | Draft/Published/Archived pills are display strings | Publishing doesn't exist; editing published content isn't possible because editing doesn't exist (accidentally safe) |
| §37 | Report versioning | 🔶 | HEAD added `ReportSnapshot` type + seeded snapshot data; `ParentReportView` accepts snapshot prop | **Detail panel ignores snapshots** (`getReportSnapshot(student, type)` reads live fields); share path passes no snapshot → fallback to live data; no supersede/current logic. Types scaffolded, semantics absent |
| §38 | Content library | 🔶 | ContentView: 6 tabs, static rows, version-control rules displayed | Nothing editable; "Create content" dead |
| §39 | Common vs student-specific content | 🟡 | `defaultLesson` copies templates into records; shared arrays never mutated by actions | Conceptually sound at data level; no formal content system |
| §40 | Roles | 🔶 | "Demo Administrator" avatar card; AdminView static user list | No role model anywhere |
| §41 | Permissions enforced | ❌ | No server authz; all client state | Nothing to enforce |
| §42 | Activity history | 🟡 | Actions prepend real entries (screening published, decision, enrolled, lesson completed) | Dates hardcoded "20 Aug"; mixed with seed events; memory-only; many required event types never recorded (shared/viewed/revoked/version-published) |
| §43 | Reports list | 🟡 | Type filter works; row click opens correct… Student 360 | Student/date/status filters absent; search dead; row click **navigates away**, orphaning the detail panel below (select ≠ view); Download PDF/Copy link/More actions dead |
| §44 | Reviews page | 🔶 | Table rows navigate correctly; chart real | Search input does nothing; type select sets state that filters nothing; due states static |
| §45 | Routing | ❌ | `activeView` useState swap in `page.tsx` | Marked NOT BUILT per spec definition. No deep links, Back exits site, refresh resets |
| §46 | Persistence | ❌ | All mutations in React state; only timezone hits localStorage | Marked NOT BUILT per spec definition |
| §47 | Data layer | ❌ | `db/schema.ts` empty; D1/R2 bindings not configured; drizzle config unused; UI mutates client state directly | Declared-but-unused DB explicitly discounted by spec |
| §48 | Workflow integrity | 🟡 | Publish button swaps to pill (in-session dup guard); enrolment gated on acceptance | Final-review-before-enrolment possible (no gating); out-of-order lesson completion allowed; superseded report decidable; rescreening overwrites history |
| §49 | Dashboard metrics | 🔶 | 2 derived, 3+ hardcoded | Counts don't move after actions except total/attention |
| §50 | Dead controls | 🔶 | See section E | ~18 inert controls |
| §51 | Misleading copy | 🔶 | "Autosaved locally" false; "Lesson record saved" memory-only; "Published and ready to share" nothing shares; Sent/Viewed/Superseded statuses fictional; "Secure report preview" simulated; "Updated a few moments ago" static | Timezone "Saved on this device" is the only true claim |
| §52 | Input validation | 🟡 | Clamp 0–100 on score inputs; observation free-text ok | NaN propagation path; no decimal rejection; no missing-value flow (defaults pre-filled) |
| §53 | Unsafe fallbacks | 🟡 | `?? students[1]` (page.tsx), `?? students[0]` (ReportsView), `?? curriculumRows[1]` (CurriculumView) | Silent wrong-student display pattern ×3 — privacy-relevant per spec |
| §54 | Duplicate actions | 🟡 | Lesson activity dedupe (HEAD); publish/decision buttons hide after use | Refresh resets guards; enrol re-click harmless-ish; Generate-report paths unguarded |
| §55 | Privacy minimisation | 🟡 | Guardian contact shown as "On file · protected" in 360; notes excluded from parent report; no PII in URLs (no URLs exist) | Guardian emails/phones sit in client bundle data; demo emails fabricated |
| §56 | Parent boundary (prototype) | 🟡 | Visually separate shell; footer literally says "demo preview represents the future parent access boundary" | Honest simulation; not security |
| §57 | Cloudflare portability | 🟡 | Already vinext-on-Worker; D1/R2 remain unconfigured; auth isolated from the demo surface | Business logic lives in client components over in-memory arrays — migration = build real data layer; framework target already correct |
| §58 | Authentication | ❌ | `chatgpt-auth.ts` (90 lines) imported by zero routes; no `headers()` usage | Dead scaffolding; README documents behaviour that doesn't execute |
| §59 | Future staff access (CF Access) | 🟡 | vinext/Worker target compatible; roles would need introducing | No redesign blocker beyond missing data layer |
| §60 | Future parent access model | 🟡 | ReportRecord/Guardian fields exist conceptually | Needs real share entities, tokens, guardian verification — all unbuilt |
| §61 | Accessibility | ✅* | Focus trap+inert+Escape+restore (AppShell), skip link, aria-current, sr-only labels, table captions, chart role="img"+values, reduced-motion, focus-visible | *Code-verified; clickable `<tr>` rows lack role/button semantics (keyboard handled, SR naming weak). Browser pass BLOCKED |
| §62 | Responsive behaviour | 🟡 | Breakpoints 1100/1024/821–1024/600px; tables collapse to labelled blocks; drawer all sizes | Code-verified only; visual pass BLOCKED (parallel session owns tree) |
| §63 | Design compliance | ✅ | CSS custom properties match DESIGN.md palette exactly; navy rail, teal reserved, thin borders, restrained radii/shadows | Compliant; no regressions observed |
| §64 | Demo students coherence | 🟡 | J/K/M/A arcs internally consistent; HEAD fixed K to 16-lesson set, corrected tier-tier mappings | J's Curriculum-A lessons/reviews not actually retained as records; magic-initial coupling (`initial === "M"`/`"A"`) drives logic |
| §65–68 | Acceptance tests | — | Executed analytically — see section C | Journey breaks at persistence + review ceiling |
| §69 | Test suite quality | 🔴 | See section H | Does not protect the product |
| §70 | Performance | 🟡 | Fine at demo scale; all views statically bundled, everything `"use client"`; Tailwind deps configured yet unused by markup; unpkg dev scripts | Scaling debt, not current problem |
| §71 | Code quality | 🟡 | Small files, clear types, single handler chokepoint (`updateStudent`) | Magic initials; unsafe fallbacks ×3; dead auth module; giant single-line JSX hurts reviewability |
| §72 | Accepted debt (DESIGN.md) | 🟡 | Two declared debts (in-memory data, simulated parent boundary) — accurately disclosed, still accurate | Both now **block** the next phase (V1 requires persistence) |
| §73–74 | V1 / Production definitions | ❌ | — | Fails both definitions |

---

## C. End-to-End Journey Test — Student M

Executed analytically against HEAD source; each step traced to handler code. Runtime confirmation BLOCKED (see audit-basis caveat).

| Step | Result | Evidence |
|---|---|---|
| 1. Open dashboard | PASS | SSR smoke test passes; AppShell renders |
| 2. Find M awaiting decision | PARTIAL | Attention queue counts M (derived), but metric tiles show hardcoded numbers; M reachable via Students list |
| 3–4. Open M → Student 360 | PASS | `openStudent("STU-0002")` routes correctly |
| 5–8. Screening score/tier/recommendation | PASS | Panel reads stored 61/Tier B/FDP-B; assessment date hardcoded |
| 9–10. Open screening report → parent experience | PASS | `onOpenParent(id, type)` → ParentReportView, separate shell |
| 11. Submit Accept | PASS | `handleDecision` updates student, stage→teal, journey item completed, activity prepended |
| 12–13. Teacher view reflects decision | PASS | Shared state; 360 strip + dashboard awaiting-count update |
| 14. Enrol | PASS | Gate `Accepted && stage includes "ready to enrol"` satisfied; progress=0 |
| 15–16. First lesson, planned view | PASS | LessonsView → LessonView key reset |
| 17. Record actual activities | PARTIAL | Remove/add conducted works; "add" inserts fixed string |
| 18. Record result | **FAIL** | No result input exists |
| 19. Observation | PASS | Textarea bound, saved on complete |
| 20. Take-home | PARTIAL | Toggle only |
| 21. Complete lesson | PASS | Status/progress/stage/activity update; duplicate-safe at HEAD |
| 22–23. Refresh → persists | **FAIL** | Everything reverted to seed |
| 24–25. Return, verify updated | **FAIL** (post-refresh) | Consequence of above |
| 26–29. Mid review conduct/compare/report | **FAIL** | No recording flow; chart shows nulls; "Generate progress report" opens parent view of null mid score |
| 30–33. Final review → completion report | **FAIL** | Not built |
| 34. Recommend next curriculum | **FAIL** | Not built |
| 35. Historical curriculum unchanged | **FAIL** | Cannot be demonstrated — no second curriculum can ever exist |

**Journey completes through step 21 (~60%) then breaks permanently at persistence and at the review/completion ceiling.**

### Versioning Acceptance (§66) — FAIL (structural)

Rubric v2 cannot be created (no CRUD). Student J's historical screening references nothing (no version FK). Rescreening any student **overwrites** `screeningScore/categories/journey[0..2]`. Report detail panel re-derives from live fields despite snapshot types existing. Mandatory test failed by design.

### Refresh / Persistence Test (§67) — FAIL ×3

Screening, lesson, parent decision: all revert on refresh. Only timezone survives.

### Reports Integrity Test (§68) — FAIL

Report belongs to correct student ✓ (id match), but values regenerate from live student fields; version not pinned; selection navigation bug strands the detail panel; "Superseded" row behaves identically to current ones.

---

## D. Structural / Architecture Findings

- **Routing**: none. View switching = `useState<StageKey>`. All 11 views in one client component tree.
- **Persistence**: none for product data. `localStorage` = timezone only. D1 binding declared, database_id placeholder, schema empty, zero queries.
- **Data modelling**: flat denormalized `StudentRecord` — one curriculum, one lessons array, three scalar score slots, journey as decorative prose array. Cannot express multiple enrolments, versions, or share records. `ReportRecord.snapshot` (HEAD) is the first snapshot-shaped type — good instinct, unwired.
- **Business logic boundaries**: handlers inline in `page.tsx` operating directly on UI state; tier/threshold/weight rules split between `demoData.ts` functions and hardcoded literals inside `ScreeningView`. Single `updateStudent` mutator is a decent seam for a future repository layer.
- **Versioning**: labels only. No entities, no references, no immutability enforcement.
- **Reports**: derived-at-render, not persisted artifacts. Snapshot plumbing half-built at HEAD (prop exists, caller doesn't pass it).
- **Parent access**: simulation only; honest footer disclosure.
- **Permissions**: absent.
- **Activity history**: append-only strings with hardcoded dates; not typed events; duplicates deduped by label at HEAD (colliding same-day events overwrite).
- **State integrity**: three silent-wrong-record fallbacks (`?? students[0/1]`, `?? curriculumRows[1]`); magic-initial branching (`student.initial === "M" ? "Curriculum A" : "B"`, `=== "A"` gates screening CTA) means logic keys on display initials, not ids/status.

---

## E. Dead / Misleading UI (complete inventory)

**Inert controls**: Add student · More filters (×3 views) · Schedule review · Save review · Edit lesson · Manage roles · Invite user · New curriculum · Create new version · Edit version · Filter/search (Curriculum + Content + Reviews + Reports search inputs) · notification bell · user caret ⌄ · Student360 "Actions ⌄" dropdown · pagination (both tables, permanently disabled) · teacher-decision override select · Download PDF · Copy link · More actions · Resources "PDF" downloads (fake files) · ReviewsView search + type filter (state changes, results never filtered).

**False statements**: "Autosaved locally · This is a demo record" (nothing autosaves) · "Lesson record saved · Curriculum progress updated" (memory-only) · "Published and ready to share" (no share exists) · Sent/Viewed/Superseded statuses + expiry "20 Sep 2026" + "First viewed 7:52 PM" (hardcoded) · "Updated a few moments ago" · "Secure report preview" · "Any manual adjustment is recorded in the screening history" (override does nothing) · Dashboard metrics 23/76/15/legend fractions · "Good morning" regardless of clock · "Used by N student records" is real (only truthful dynamic bit there ✓).

*(Pre-HEAD, Student360 "Open full journey" was a literal `setTimeout(() => undefined, 0)` placeholder — HEAD wired it to navigate. One dead control fixed.)*

---

## F. Data Integrity Risks

1. **History overwrite**: re-screening replaces original score/categories/tier/journey head (`journey.slice(3)`).
2. **Silent wrong-student display**: `find(...) ?? students[i]` ×3 — spec-flagged privacy pattern.
3. **Live-data reports**: reopening an old report shows current values (until snapshot wiring lands) — old scores mutate when student changes.
4. **NaN corruption**: `Number("1e")` → NaN bypasses clamp → "NaN/100" overall, NaN tier comparisons false-everywhere.
5. **Out-of-order lesson completion**: complete L6 first → progress jumps, stage string desyncs; "current" pointer logic patched at HEAD but ordering still unenforced.
6. **Refresh amnesia**: every action reversible by F5.
7. **Decision replay**: refresh after parent decision returns report to "Awaiting response" — decision re-decidable; journey item safe (label-matched update) but activity entries accumulate variants.
8. **Label-keyed dedupe**: two distinct events sharing a label merge into one.
9. **Multi-curriculum impossibility**: enrolling after completion would clobber the only lessons array (currently unreachable — flow absent — which is the only reason corruption hasn't manifested).
10. **Magic-initial logic**: rename a demo student initial and stage strings/CTAs break silently.

---

## G. Security / Privacy Readiness

**Prototype-safe** (current): separate visual shells; guardian contact masked in staff UI ("On file"); internal notes excluded from parent report by explicit copy + code; no secrets committed (placeholder DB id, no API keys found); no personal data in URLs (no URLs).

**Production-safe**: nothing. No authentication executed (`chatgpt-auth.ts` imported nowhere — dead scaffolding), no server-side authorization, no report-level authorization, no share tokens, no role enforcement, guardian PII shipped inside the client bundle (`initialStudents` literal), all "security" copy is decorative. DESIGN.md honestly declares this debt.

---

## H. Testing Quality

Current suite (HEAD):

- `rendered-html.test.mjs` — SSR smoke + heavy source-regex contract checks
- `timezone.test.mjs` — real math assertion (genuinely good)
- `integrity.test.mjs` — data-function assertions (genuine behaviour, tiny)

| Category | Status |
|---|---|
| Meaningful behavioural tests | Timezone midnight scheduling ✓; programme/lesson-count contract ✓; report-snapshot retention (seed-data only) |
| Source-code regex tests | Majority of suite — brittle, tautological, refactor-hostile |
| Missing: scoring math | Weights/boundaries/NaN untested |
| Missing: workflow transitions | Valid/invalid transition blocking untested |
| Missing: lessons | Repeat-completion idempotency untested |
| Missing: parent linkage | Decision→report→student correctness untested beyond regex |
| Missing: routing | Only SSR dashboard smoke |
| Missing: persistence | Nothing survives reload; untested (nothing to test) |
| Missing: authorization | N/A — none exists |

**Critical finding**: **the suite as committed at HEAD cannot pass at HEAD** — updated assertions expect `getReportSnapshot(selectedReport)` (single arg) and identifier `onOpenSelectedParent`, neither present in HEAD `ReportsView.tsx` (verified via `git show`). The parallel session committed test expectations ahead of implementation. The green `npm test` run during this audit executed against the pre-drift tree.

**Verdict**: the suite does not currently protect the product from regressions — it encodes intent, not behaviour, and is presently red-by-construction at HEAD.

---

## I. Prioritised Remaining Work

### P0 — Required before continuing feature development

| Item | What/Why | Files | Dependencies |
|---|---|---|---|
| Resolve parallel-session collision | HEAD contains red tests vs its own source; tree mid-rewrite. Land in-flight snapshot/integrity work as one coherent commit; make `npm test` green at tip | whole repo | none |
| Introduce data/repository layer | Interface behind `updateStudent` now (localStorage/D1 impl later). Everything below depends on state surviving and being queryable; adding features onto ephemeral UI state compounds rework | new `app/lib/repository.ts`, `page.tsx` | collision resolved |
| Fix `?? students[i]` fallbacks ×3 | Explicit not-found state instead of silent wrong-student display. Privacy-relevant | `page.tsx:27`, `ReportsView.tsx`, `CurriculumView.tsx` | none |

### P1 — Required for functional V1

| Item | What/Why | Dependencies |
|---|---|---|
| URL routing | vinext routes or hash router for all StageKeys + student/lesson/report params; deep links, Back/Forward, refresh-in-place | repository |
| Persistence adapter | localStorage acceptable for V1, behind repository | repository |
| Multi-curriculum data model | `Enrolment {curriculumCode, version, startDate, status, lessons[]}` array per student; journey derived from enrolments | repository |
| Review recording flows (mid/final) | Reuse screening wizard targeting review slots; gate by lesson progress ≥6 / ≥12 | multi-curriculum model |
| Completion + renewal transitions | Completion record + conclusion capture; renewal creates *new* Enrolment, never mutates old | multi-curriculum model |
| Report artifacts as immutable snapshots | Persist report at publish; detail/share render artifact only; supersede creates v2, old becomes Superseded; share references specific version (finish in-flight work) | repository |
| Dead-control purge + derived dashboard | Implement or remove every control in section E; derive all metrics from store; replace magic-initial logic with status/id conditions | repository |

### P2 — Production hardening

Real authentication · server-side authorization per role/student/report · D1 + Drizzle migrations replacing localStorage · R2 for take-home/resource assets · error boundaries + not-found routes · typed activity-event log with real timestamps · backup/UAT/deployment configuration · security review.

### P3 — Polish / optimisation

Code-split views per route · adopt RSC for static surfaces (parent report, lists) · remove unused Tailwind deps or commit to utilities · vendor devtools scripts (react-grab/react-scan from unpkg) · printable report styles (`@media print`) · clickable `<tr>` → real link/button semantics · extract shared table/filter primitives.

---

## §75 Final Summary

### Current State

**Current classification: Prototype** (interactive high-fidelity; not Functional V1).

### Fully Complete

Design-system compliance · accessibility foundation (drawer focus management, skip link, ARIA labelling, reduced motion) · timezone subsystem incl. midnight scheduler (tested) · screening scoring math (deterministic, correct tier mapping as of HEAD) · responsive layout grammar.

### Partially Complete

Screening workflow (works, not validated/persisted) · lesson delivery (recordable except results) · parent decision loop (session-scoped) · Student 360 (coherent, some hardcoded meta) · students/lessons lists (search+status filters only) · journey timeline · activity history · report content · Cloudflare portability scaffolding.

### UI Only

Dashboard metrics · reviews page controls · reports share-record/expiry/PDF · curriculum library/detail editing · content library · assessment admin · take-home templates · roles/users · resources/downloads · version lifecycle displays.

### Not Built

Routing · persistence · data layer · multi-curriculum model · mid/final review recording · curriculum completion · renewal · image handling · permissions · executed authentication · report versioning semantics.

### Top 10 Remaining Items

1. Land parallel work; green tests at tip (P0)
2. Repository/data-layer abstraction (P0)
3. Safe not-found handling replacing `?? students[i]` (P0)
4. Routing (P1)
5. Persistence adapter (P1)
6. Enrolment entity + multi-curriculum model (P1)
7. Review record/compare/report flows (P1)
8. Completion + renewal transitions (P1)
9. Report artifacts as immutable snapshots, fully wired (P1)
10. Dead-control purge + derived dashboard (P1)

### Safe to Continue Building?

**NO — structural work required first.**

The app is a well-crafted simulation whose UI outruns its data model: state evaporates on refresh, screens swap in a single useState, and one flat student record cannot express the curriculum/versioning/history requirements the next features need. Items 1–3 are days-scale; skipping them means every P1 feature gets built twice — once on the prototype's state shape, once on the real one.

### Estimated Scope Coverage

**Agreed product scope implemented: ~22%**

Functionality-weighted; UI presence deliberately not credited.
