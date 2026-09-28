# Tuition360 — Project Freeze & Resume Manifest

**Read this document first, before doing anything substantial.** It is an
index and resume point, not a source of truth in its own right. Where it
conflicts with a referenced document or with actual code, the more recent,
phase-specific document and the code win — see §20.

Frozen state, as of this manifest:

- **Local release verdict:** `LOCAL RELEASE CANDIDATE VERIFIED WITH EXPLICIT HOSTED GATES`
- **Domain-design verdict:** `DOMAIN MODEL SUFFICIENT FOR PLANNED NEXT VERSION`

This manifest does not do, propose, or invent any new feature or design
work. It exists only to make an arc that is genuinely finished legible to
someone (human or AI) with zero conversational memory of how it got here.

---

## 1. Repository identity

- **Branch (at manifest time):** `claude/project-freeze-resume-manifest-gsl4yh`
- **HEAD commit (base):** `087b7dd6ed3728d04ee2dddcbf5d07eba4a2f1b2`
- **Package version:** `0.9.0-rc.1` (`package.json`) — unchanged by this
  manifest; see `docs/product/DECISIONS.md`, "Release-candidate identity
  retained at 0.9.0-rc.1," for why the version string does not advance on
  a documentation-only pass.
- **Node requirement:** `>=22.13.0` (`package.json` engines)
- **Package manager / lockfile:** npm, `package-lock.json` present at repo
  root.
- **Authoritative test-count evidence (from docs, not re-run):**
  `npm test`: **742/742 passing**, both in the working tree and in an
  independently cloned, dependency-fresh checkout of the same commit
  (`docs/RELEASE_NOTES_LOCAL_RC.md`, P7 gate, 2026-09-24). This manifest did
  not re-run the suite — see §22.

---

## 2. Authoritative documents (index, not a copy)

| Area | Document |
|---|---|
| Product overview / current journey | `docs/product/PRODUCT.md`, `docs/RELEASE_NOTES_LOCAL_RC.md` |
| Architecture / invariants | `docs/ARCHITECTURE.md`, `docs/DOMAIN_INVARIANTS.md` |
| Decision register / scope & non-goals | `docs/product/DECISIONS.md` |
| Risks / assumptions / open decisions / release blockers | `docs/product/RISKS.md` |
| Quality & release evidence | `docs/QUALITY_EVIDENCE.md`, `docs/RELEASE_RC1.md`, `docs/RELEASE_NOTES_LOCAL_RC.md` |
| Accepted debt register | `docs/ACCEPTED_DEBT_REGISTER.md` |
| Migration / deployment | `docs/M1_MIGRATION_0011_FORENSICS.md`, `docs/DEPLOYMENT.md` |
| Mutation testing | `docs/M3_MUTATION_TESTING_REPORT.md` |
| Demo / portfolio | `docs/PORTFOLIO_MODE.md`, `docs/CASE_STUDY.md`, `docs/DEMO_WALKTHROUGH.md` |
| Foundation / package-readiness | `docs/implementation/ZEREN_FOUNDATION.md` |
| Learning-operations domain model (P6B) | `docs/product/LEARNING_OPERATIONS_DOMAIN_MODEL.md` |
| E1A — flexible enrolment relationships | `docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md` |
| E2A — educator/staff assignment | `docs/product/E2_EDUCATOR_STAFF_ASSIGNMENT.md` |
| E3A — cohorts/group delivery | `docs/product/E3_COHORTS_GROUP_DELIVERY.md` |
| C2A — multi-learner access scoping (security gate) | `docs/security/C2_MULTI_LEARNER_ACCESS_SCOPING.md` |
| E4A — programme/curriculum structure | `docs/product/E4_PROGRAMME_CURRICULUM_STRUCTURE.md` |
| Traceability | `docs/product/TRACEABILITY.md` |

This manifest links to these; it does not restate their fine-grained
content. Read the linked document before acting on any of its subject
matter.

---

## 3. Current product baseline (IMPLEMENTED, frozen RC)

Tuition360 today implements exactly one operational journey per
student/curriculum cycle (`docs/RELEASE_NOTES_LOCAL_RC.md`):

```
Student -> Guardian -> Screening -> Recommendation -> Parent Decision
  -> Enrolment -> Lesson Delivery -> Mid-Stage Review -> Continue Lessons
  -> Final Review -> Report -> Share Report -> Next Curriculum
  -> New Enrolment -> Lesson Delivery again
```

**Invariants currently enforced (do not weaken, do not assume superseded by
any E-series design — every E-series document above explicitly preserves
these):**

- Enrolment pins the exact `CurriculumVersion` it started against, for life.
- Screening pins exact assessment/rubric versions used.
- A published `CurriculumVersion` is immutable; only a `draft` may be edited.
- A completed `LessonSession` is immutable.
- Completing the final lesson does **not** complete the enrolment.
- Completing a mid-stage review does **not** complete the enrolment.
- Only Final Review completion transitions an enrolment to `completed`
  (sole completion authority).
- A `ReportVersion` is immutable once created; a correction creates a new
  version, never an in-place edit.
- "Next curriculum" always creates a **new** enrolment — there is no
  mutable "current curriculum" pointer on one long-lived enrolment.
- Historical enrolments are never repointed/retargeted.
- Parent report links are exact, version-bound, read-only (hashed
  single-use/expiring bearer token, no parent account).
- Progress is always a derived, read-only projection — never a separately
  written/duplicated field.
- RBAC today is **permission-level, centre-staff-wide** — `CENTRE_ADMIN`/
  `TEACHER` — not assignment- or ownership-scoped. "Current teacher
  row-scope assumption" is an **explicitly open, undecided** product
  decision (`docs/product/DECISIONS.md`), not a bug and not resolved by
  any E-series document.
- No parent portal/account exists or is designed.
- No full assignment/submission lifecycle exists (take-home notes are
  staff-authored guidance only, never graded/submitted).

Everything above is **implemented and shipped** in the frozen RC. Nothing
in §8–§13 (the E-series designs) is implemented. Do not conflate the two.

---

## 4. Release evidence (strongest verified local evidence, summarized)

Source: `docs/RELEASE_NOTES_LOCAL_RC.md`, `docs/QUALITY_EVIDENCE.md`,
`docs/ACCEPTED_DEBT_REGISTER.md` §A (P7 gate, 2026-09-24). Not re-run by
this manifest.

- Clean-clone reproducibility: `npm ci`, `npm test`, `npm run build`,
  `npm run build:demo`, `npx tsc --noEmit`, `npm run lint` all pass from a
  disposable clone (no carried-over `node_modules`/build output/local DB,
  no symlinks, no absolute developer-machine paths).
- `npm test`: 742/742, in-tree and in a fresh clone.
- `npx tsc --noEmit`: clean. `npm run lint`: 0 errors (2 pre-existing
  warnings confined to a generated file). `npm audit --omit=dev`: 0
  vulnerabilities.
- Local clean migration bootstrap (empty SQLite → full 0001–0015 chain):
  clean schema, FK/integrity checks clean — **empty-DB-only**, see §15.
- Historical migration-upgrade fixtures (`tests/h2-migration-upgrade-*`):
  22/22 passing, correctly reproducing the known migration-0011 issue on
  populated pre-0011 databases as expected behavior (not a regression).
- Backup/restore rehearsal, full golden journey, permission-matrix
  acceptance (Admin/Teacher/unauthorized), data-integrity checks,
  package-boundary isolation for all four Zeren Foundation packages, and
  the named release-gate regression suite (enrolment-status bypass,
  seed-independent recommendation, report-share domain protection, IDOR,
  curriculum immutability, final-review completion authority,
  next-curriculum idempotence, report-version immutability,
  revoked/expired share behavior, CSV/XLSX/JSON injection defenses,
  request-context redaction, production-bundle isolation) all pass.
- Performance/load, stability/failure-injection, accessibility/responsive,
  and demo-determinism evidence: see `docs/QUALITY_EVIDENCE.md` and
  `docs/RELEASE_RC1.md` directly — not reproduced here.
- Production/test/demo isolation: two runtime modes (Portfolio demo,
  backend-free; production, Cloudflare Worker + D1) share one domain
  service; production-bundle isolation tests confirm no test/demo-only
  code reaches the production bundle.

---

## 5. Important defects found and closed (historical, load-bearing)

From `docs/RELEASE_NOTES_LOCAL_RC.md` and `docs/product/DECISIONS.md`:

1. **Enrolment-status bypass** — a generic status-edit path let staff push
   an enrolment straight to `in_progress`, skipping lesson/review
   scaffolding. **Class:** authorization/workflow-integrity bypass.
   **Fixed.** Regression: release-gate enrolment-status-bypass test.
2. **Hard-coded curriculum recommendation IDs** — tier→curriculum matching
   resolved three hardcoded demo curriculum IDs instead of resolving by
   tier + published status, so a real centre's own curricula could never
   be recommended. **Class:** seed-data coupling / correctness. **Fixed.**
   Regression + adversarial non-seed fixture coverage.
3. **Parent-report token/path leakage in request logging** — a guardian
   bearer token was logged via the raw request pathname
   (`worker/parent-report.ts`). **Class:** credential/secret leakage into
   logs. **Fixed** via `routeClassOf` path redaction. Regression:
   `tests/request-context.test.mjs`, `tests/request-context-boundary.test.mjs`.
4. **Report-share / domain protection hardening** — the guardian share
   token is always server-generated, never client-suppliable. **Fixed**
   (commit `c323e15`). Regression: report-sharing test coverage.
5. **Sibling of the enrolment-bypass pattern, caught later** — the
   cross-student row-level access-scoping fix, "C1: enforce row-level
   access scoping at the repository layer" (commit `c73497c`), closed an
   IDOR-class cross-student data leak at the repository query layer
   (`scopeCondition`/`STUDENT_ID_SCOPED_COLLECTIONS`). **Class:** IDOR /
   cross-tenant data leakage. **Fixed.** This is the mechanism C2A (§12)
   extends — never replaces — for multi-learner resources.

These regressions are permanent and load-bearing: do not remove, weaken, or
"simplify away" any of the tests protecting them without understanding why
they exist.

---

## 6. Foundation state (Zeren Foundation)

Source: `docs/implementation/ZEREN_FOUNDATION.md` (authoritative; do not
inflate beyond this).

| Module | Maturity | Notes |
|---|---|---|
| Pagination | **Level 3** | Zero domain coupling, real enforced boundary test, packs/installs in isolation, zero runtime deps. |
| Data Exchange | **Level 3** | Physically relocated to `packages/zeren-data-exchange/`; registry parameterized (caller-supplied `DataExchangeRegistry`); packs/installs in isolation. |
| Test Harness | **Level 3** | Zero domain coupling and zero reusable-auth coupling, both enforced; Node-only, declared. |
| Request Context | **Level 3** | Generic core has zero dependencies of any kind; `reusable-auth`'s `createRequestId` is injected by the Tuition360 integration layer, not imported inside the core. |

- **No module is Level 4.** Level 3 means "package-ready internal reusable
  boundary, awaiting second real application proof" — not proof of reuse.
  No module may be described as production-proven-reusable or as having a
  second consumer; none exists.
- **Reusable Auth is separate, external, vendored (`.tgz`), and
  off-limits to modify.** It is Level 2 from this repository's vantage
  (real internal multi-site reuse inside Tuition360, but this repo has no
  visibility into any consumer outside itself). Do not casually modify it.

---

## 7. Future design state — one-line summary per arc

Full detail lives in each arc's own document (§2). Do not re-derive these
from memory; read the source document before acting on any of them.

| Arc | Problem solved | Principal decision | Status | Hard gate |
|---|---|---|---|---|
| P6B (Learning-ops domain model) | What does the domain actually look like across provider archetypes? | Confirmed current model's shape; sketched E1–E4 as roadmap *definition*, not commitment | Design only | None |
| E1A (flexible enrolment relationships) | Concurrent/planned/sequenced enrolments for one learner | `relationshipType: independent \| progression` on `Enrolment`; approval ≠ commencement, derived `canStartDelivery` | Locally implemented and verified; 0016 pre-publication audit | 0011 reconciled; staging application of 0016 pending |
| E2A (educator/staff assignment) | Who is responsible for a learner's specific programme, distinct from who delivered/reviewed/assessed | New `enrolment_staff_assignments` join table; many-to-many, append-only, **descriptive/operational only — never an authorization predicate** | Design only, not implemented | Separate scoped implementation and audit |
| E3A (cohorts / group delivery) | Represent a shared teaching event across learners without corrupting individual learning records | `Cohort`/`CohortMembership`/`CohortAssignment` + shared `DeliverySession` + per-learner `IndividualLearningRecord` (Option B) | Design only, not implemented | C2 (security, hard gate — see §13) |
| C2A (multi-learner access scoping) | Authorize reads/writes on resources relating to more than one learner without weakening C1 | ANY-participant read + strict field-level information separation; new additive `scopeCondition` branch; C1 untouched | Design only, not implemented | Must itself be implemented + its own security/mutation tests green **before** any E3 shared-resource route ships |
| E4A (programme/curriculum structure) | Does the catalog need new hierarchy to represent what a provider offers? | **No new Programme entity.** At most an optional, non-enrolable `ProgrammeSeries` grouping + optional descriptive metadata (`learningArea`, `levelLabel`, `displayOrder`), all presentational, all on `CurriculumDefinition` only | Design only, not implemented | Separate scoped implementation and audit |

---

## 8. E1A summary — Flexible Enrolment Relationships

(`docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md`)

- **Designed and final:** `independent` and `progression` relationship
  kinds only. **Supplementary and Replacement are explicitly deferred**,
  not implemented, and not merely unmentioned — E1A found their v1
  behavior would be identical to `independent` (Supplementary) or require
  a new lifecycle transition the status machine doesn't have
  (Replacement).
- Approval ≠ commencement: creating a `createProgressionEnrolment` is the
  approval act; a separate derived `canStartDelivery` (predecessor
  `status === "completed"`) gates actual lesson delivery.
- Multiple concurrent independent enrolments per learner are legitimate and
  must render distinctly (not collapsed to one "current" enrolment).
- A progression successor may exist **before** its predecessor completes.
- Relationship is explicit, persisted domain data (`relationshipType`,
  `predecessorEnrolmentId`) — never inferred from curriculum name, code, or
  insertion order.
- **Locally implemented and verified.** Migration 0016 adds the two columns
  on `tuition360_enrolments` additively and is the subject of the final
  pre-publication audit. It has not been applied remotely.

---

## 9. E2A summary — Educator/Staff Assignment

(`docs/product/E2_EDUCATOR_STAFF_ASSIGNMENT.md`)

- Six previously-collapsed concepts kept distinct: identity, RBAC
  authorization, educator capability, assignment, delivery attribution,
  assessment/review attribution.
- **Authentication identity** (who is logged in) and **RBAC authorization**
  (`CENTRE_ADMIN`/`TEACHER`, what they may do) are unchanged, owned by
  `@zeren/reusable-auth` + the existing flat permission manifest — E2 does
  not touch this boundary.
- **Educator/staff assignment** (who is responsible for a learner's
  specific enrolment) is a new concept: a many-to-many, append-only,
  historical `enrolment_staff_assignments` join table. Undifferentiated
  role with an optional non-behavioral descriptive label — no persisted
  role enum in v1.
- **Actual delivery/review actor attribution** is **already correctly
  implemented today** and untouched: `ActivityRecord.actorStaffId` (who
  performed this action), `Review.reviewerId`, `AssessmentSession.teacherId`
  are independent facts from assignment and must never be inferred from or
  conflated with it.
- **Hard decision (§20 of that document): assignment is descriptive/
  operational only — it never determines, narrows, or expands
  authorization.** RBAC remains the sole authorization mechanism. This is
  deliberately conservative and does not resolve the still-open "teacher
  row-scope" product decision (§3).
- **Not implemented.** Migration-gated (new join table, additive only).

---

## 10. E3A summary — Cohorts / Group Delivery

(`docs/product/E3_COHORTS_GROUP_DELIVERY.md`)

- Chosen model (Option B, confirmed at a mid-session checkpoint): a shared
  `DeliverySession` entity (the teaching event, written once) plus a
  per-learner `IndividualLearningRecord` (completion, score, observations,
  take-home — everything genuinely learner-specific).
- 1-to-1 delivery becomes the one-participant degenerate case of the same
  model for **new** deliveries — existing, already-recorded `LessonSession`
  rows are **not** retroactively reinterpreted or migrated into the new
  shape.
- Cohort membership references `Enrolment`, not `Student` (mirrors E2A's
  identical reasoning). Membership is append-only/historical.
- Flexible membership, not lockstep — divergent learner progress within one
  cohort is the expected case, not an edge case.
- `Cohort` does not pin a `CurriculumVersion` — only each member's own
  enrolment does. This is a hard, load-bearing preservation of E1A's
  pinning invariant.
- **`CohortAssignment` (cohort↔staff) is a sibling table to E2A's
  `StaffAssignment`, not a dependency on it** — E3 does not require E2 to
  ship first.
- **NO E3 shared-resource read path may ship before C2** (§13) — stated by
  E3A itself as a hard gate, and independently re-confirmed by C2A.
- **Not implemented.** Migration-gated (five new concepts: `Cohort`,
  `CohortMembership`, `CohortAssignment`, `DeliverySession`,
  `IndividualLearningRecord`).

---

## 11. C2A — Multi-Learner Access Scoping (SECURITY HARD GATE)

(`docs/security/C2_MULTI_LEARNER_ACCESS_SCOPING.md`)

**This section is deliberately the most visible one in this manifest.**

- **Existing C1** (`scopeCondition` / `STUDENT_ID_SCOPED_COLLECTIONS`,
  `worker/repositories/d1-edutrack-repository.ts`) assumes **one row → one
  studentId**. This assumption is structurally correct for every resource
  that exists in the shipped RC today, and **C1 is not replaced, weakened,
  or reinterpreted by C2 in any way.**
- A future `DeliverySession`/`Cohort` (E3) breaks that single-learner
  assumption — a `DeliverySession` legitimately relates to multiple
  learners at once.
- **C2A's decision:**
  - Preserve C1 unchanged for every existing single-learner resource.
  - Add a **narrow, additive, relation-aware/shared-resource authorization
    primitive** (an `EXISTS`-style membership check reusing C1's existing
    subquery shape) for exactly the two new multi-learner resource types.
  - **ANY-participant access** governs whether the shared session/cohort
    row itself is visible, composed with **strict information
    separation**: no per-learner narrative/score/observation data may ever
    live on the shared row — it lives only on the independently-scoped
    `IndividualLearningRecord`, re-filtered per member on every read.
  - **No generic ABAC/policy engine.** Two new resource types get one new
    scoping shape, not a rules engine.
  - `StaffAssignment`/`CohortAssignment` are never read by any
    authorization check (extends E2A's identical decision).
  - The parent-report token-based access path (`worker/parent-report.ts`)
    is proven structurally unreachable from any C2 primitive and must stay
    that way.
- **Mandatory rollout order, stated as non-negotiable by both C2A and E3A:**

  ```
  C2 primitive implemented
    → C2 security tests green (full matrix, §34 of C2A)
    → C2 mutation-testing plan (§35 of C2A) executed, every mutant
      killed or verified equivalent
    → ONLY THEN: E3's shared DeliverySession read path may ship
    → then, in order: participant mutation, individual records, cohorts
  ```

- **Not implemented.** No schema, no migration, no production code exists
  for C2 today. This document is itself design-only, same as every
  E-series document.

---

## 12. E4A summary — Programme/Curriculum Structure

(`docs/product/E4_PROGRAMME_CURRICULUM_STRUCTURE.md`)

**This is the arc most likely to be mis-remembered — its own task brief
sketched candidate options (including a possible Programme→Curriculum→
CurriculumVersion three-tier hierarchy) that the session's own evidence
then rejected. The final, confirmed conclusion below is what was actually
decided — do not resurrect the brief's original candidate framing.**

- **Curriculum vs Programme:** the **same entity**. "Programme" is already
  the dominant informal/user-facing synonym for "Curriculum" throughout the
  existing product UI (student/parent/teacher-facing screens already say
  "Programme"; "Curriculum" survives as the internal/admin/authoring name).
  This is **confirmed status quo, not a proposed rename** — zero code
  change follows from this finding.
- **No new Programme entity.** Tested against 10 provider archetypes; 7 of
  10 are fully supported today or by already-designed E1; the rest resolve
  without a new entity once actual behavior (not label) is checked. **A
  first-class `Programme` tier above `CurriculumDefinition` was explicitly
  rejected** — no archetype produces a behavioral fork a third tier would
  resolve.
- **Enrolable unit is unchanged: `CurriculumVersion`, pinned per enrolment,
  for life.** Nothing in E4A weakens this.
- **The one real, evidenced structural gap:** organizing a recognizable
  family of related offerings for catalog *navigation* (a real example
  already exists in the seed data's own tier-family). Satisfied by an
  **optional, non-enrolable, non-versioned `ProgrammeSeries` grouping**
  (0/1 cardinality — a curriculum belongs to zero or one series, never
  many) plus optional presentational `learningArea`/`levelLabel`/
  `displayOrder` metadata, all nullable, all on `CurriculumDefinition`
  only.
- **No Module/Component entity, no Track entity, no prerequisite/
  co-requisite enforcement engine, no generic graph engine** — all
  explicitly evaluated and rejected as unearned complexity.
- Catalog metadata is **strictly descriptive** — it can never become an
  implicit or fallback authority for learner progression. That authority
  stays exactly where E1A already placed it
  (`relationshipType`/`predecessorEnrolmentId`).
- **Not implemented.** Migration-gated if the optional `ProgrammeSeries`
  table is ever built (four new nullable columns + one new small table,
  additive only).

---

## 13. Domain-design arc status

**Verdict: DOMAIN MODEL SUFFICIENT FOR PLANNED NEXT VERSION.**
(E4A §58, independently corroborated by P6B/E1A/E2A/E3A/C2A each reaching
the same underlying conclusion.)

- **E5 (Organisation/Branch) is NOT automatically next.** The only concrete
  multi-organisation gaps found across the entire arc (a single hardcoded
  active-school lookup, globally-unique rather than per-school curriculum
  codes) were already classified by P6B as real-but-not-blocking, and
  nothing in E1A/E2A/E3A/C2A/E4A surfaced a *new* multi-organisation
  requirement.
- **Single-centre operation remains an acceptable, deliberate scope** — not
  an oversight.
- Future multi-organisation/branch work should occur **only when real
  product need justifies it**, not because an old roadmap once implied it.

---

## 14. Migration 0011 gate

Source: `docs/M1_MIGRATION_0011_FORENSICS.md`, `docs/product/RISKS.md`,
`docs/ACCEPTED_DEBT_REGISTER.md` §B.

**Known locally (fully reproduced with real SQLite, not inferred):**

- `migrations/0011_student_guardian_field_limits.sql` rebuilds
  `tuition360_students`/`tuition360_guardians` via a same-connection
  DROP-and-RENAME-in pattern.
- Applied to an **empty** database: succeeds cleanly.
- Applied to a **populated** database (any DB where other tables already
  hold live FK references into students/guardians — i.e. the normal shape
  of a real, in-use database): **fails at COMMIT** — SQLite's deferred
  foreign-key counter treats the dropped-and-replaced table as having
  orphaned every referencing row, and this is not reconciled by the
  subsequent rename. The failure mode, under this session's SQLite-based
  transaction model, is a **clean atomic rollback** — no partial state
  survives, verified directly.
- A corrected proposal exists (`tests/fixtures/0011-corrected-proposal.sql`,
  disables FK enforcement around the rebuild, self-transactional) and is
  fixture-tested to work from populated data through to HEAD schema — but
  is **NOT applied to the authoritative migration file.**

**Current hosted reconciliation (2026-09-26, supplied by the product owner;
not independently queried in this local session):**

- Staging has 0001–0015 and 9001–9008 applied; 0011 is published historical
  migration history and will not be rewritten.
- Staging foreign-key and integrity checks are clean, and its current
  `tuition360_enrolments` table is the expected pre-E1 schema.
- Migration 0016 has not been applied remotely. Its staging application is
  gated only on this final local pre-publication audit.

The product owner supplied this reconciliation as authoritative for the
current session. No Cloudflare, D1, or Wrangler access is claimed here.

**Safe decision tree (high level — see the forensics document's full
decision matrix for the actual evidence-gathering steps per case):**

| Authoritative DB state | Safe action |
|---|---|
| Empty/disposable | Safe to edit historical 0011 in place, then re-run/rebuild |
| Populated, pre-0011 | Do NOT edit historical 0011; gather evidence, likely needs the corrected body applied for real, not a historical edit |
| Populated, successfully post-0011 | Do NOT edit historical 0011; if repair is needed at all, it must be a NEW forward migration, never a rewrite of 0011's text |
| Populated, attempted-and-failed | Do NOT edit historical 0011 yet; first confirm which failure-state model actually applies (clean rollback vs. partial state) |
| Unknown (historical decision tree) | **Gather more evidence before acting — full stop.** Never guess. |

**Historical freeze rule, now superseded for E1:** no future
schema-evolution implementation was to begin until the authoritative 0011
migration-history decision was made. That decision is now supplied as
complete for staging sequencing. 0016 remains unpublished until this local
pre-apply audit passes; E2/C2/E3/E4 remain outside this session.

---

## 15. Cloudflare gate

- **Hosted/Cloudflare state is not independently verified by this local
  session.** The product owner supplied current staging reconciliation for
  0011 and the pre-E1 schema; no Cloudflare resource was inspected or
  mutated here.
- An isolated staging Worker/D1 rehearsal was performed once
  (2026-09-10, per `docs/RELEASE_NOTES_LOCAL_RC.md`), **without** live
  Cloudflare Access verification.
- **Do not infer hosted status from `wrangler.jsonc` or any other
  configuration file.** Configuration describing what *should* happen is
  not evidence of what has happened on the actual hosted infrastructure.
- **No credentials should be requested as part of routine local work.**
- Hosted work resumes only when explicitly authorized by the product
  owner, and starts by obtaining authoritative infrastructure state — never
  by deploying first.

---

## 16. What a future session must NOT do

**This list is complete and non-negotiable. Every item exists because this
project specifically found, or specifically guarded against, that exact
failure mode at some point in its history. Do not summarize, trim, or
paraphrase this list — treat it as load-bearing as the code itself.**

- Do not assume hosted D1 state.
- Do not infer hosted state from configuration or local files. The current
  product-owner-supplied evidence records 0011 as applied published
  historical migration history with clean checks; do not rewrite it. Migration
  0016 remains unapplied remotely until its explicitly authorized staging
  application.
- Do not claim production-proven behavior. Nothing in this project has
  been verified against live Cloudflare/D1/Access.
- Do not implement E3's shared-resource read path before C2 is implemented
  and its own security tests (and mutation-testing plan) are green.
- Do not infer progression, sequencing, or "successor" relationships from
  curriculum names, subjects, codes, or catalog order/series membership —
  the seed data's own tier-named curricula (`FCP-A → FDP-B → ACP-C`) are
  the concrete, present-day example of exactly this trap; only
  `relationshipType`/`predecessorEnrolmentId` (E1) has that authority.
- Do not collapse RBAC (system-role authorization) and staff/educational
  assignment into one concept — they are permanently independent facts by
  design (E2A §4/§20/§29); neither may ever imply the other.
- Do not reinterpret or retroactively migrate legacy `LessonSession` rows
  into the new `DeliverySession`/`IndividualLearningRecord` shape — E3A's
  model applies to new deliveries only.
- Do not infer staff assignment (who is responsible for a learner) from
  `ActivityRecord.actorStaffId` or any other event/audit actor field — the
  actor is evidence of who performed one specific action, never evidence
  of assignment; conflating them was explicitly evaluated and rejected as
  historical-truth corruption (E2A §10/§37).
- Do not introduce "one active enrolment per learner" — multiple
  concurrent independent enrolments are a legitimate, designed-for case
  (E1A), not an anomaly to constrain away.
- Do not add E5 (Organisation/Branch) simply because an old roadmap once
  implied it — it requires a real, evidenced product need, which does not
  currently exist (§13).
- Do not inflate any Zeren Foundation module above Level 3 — no module has
  a second real consuming application, and "packs and installs cleanly in
  isolation" is boundary proof, not reuse proof.
- Do not modify `@zeren/reusable-auth` casually — it is vendored, external,
  and off-limits; any change requires a new vendored package version, not a
  Tuition360-local edit.

---

## 17. Resume paths

Exactly three legitimate immediate paths. No other work should begin
without the product owner explicitly choosing one of these.

### Path A — Migration / hosted reconciliation

Only when **explicitly authorized** by the product owner. The 0011 hosted
reconciliation is now complete according to supplied 2026-09-26 staging
evidence; any later hosted action must still begin with authoritative state
and must not deploy first. Migration 0016 remains unapplied until its local
pre-publication audit completes.

### Path B — Future product implementation

**E1's local schema-affecting work is now past the migration-0011 gate**
according to the supplied reconciliation. E2/E3/C2/E4 remain separately
gated and are not started by this manifest. Likely
implementation order, per the arc's own stated dependencies — but defer to
the source documents' own ordering if it differs from this summary:

```
E1  (independent + progression enrolment relationships)
→ E2 (educator/staff assignment — does not require E1, but composes with it)
→ C2 (security primitive) — must be implemented and its tests green
→ E3 (cohorts/group delivery) — shared-resource routes only after C2 clears
→ E4 (as required by its own final verdict — optional metadata/grouping only)
```

### Path C — Portfolio / demo work

May use the frozen Local RC (`docs/PORTFOLIO_MODE.md`,
`docs/DEMO_WALKTHROUGH.md`) freely, without any hosted claim. No
Cloudflare work required or implied.

---

## 18. Restart checklist

Before changing any code:

- [ ] Read this manifest in full.
- [ ] Read the specific design document(s) relevant to the task at hand
      (§2/§8–§12) — do not act from this manifest's summary alone.
- [ ] Verify current branch / HEAD commit against §1 (this manifest may be
      stale by the time it's read).
- [ ] Confirm whether hosted/Cloudflare work is explicitly authorized for
      this session — if not, do not attempt it (§15).
- [ ] If any schema work is planned, confirm migration 0011's authoritative
      status first (§14) — do not proceed on an assumption.
- [ ] Identify which frozen-RC invariant(s) (§3) the planned work touches,
      if any.
- [ ] Define the regression test that would catch a mistake **before**
      making the change, not after.
- [ ] Do not broaden scope beyond what was explicitly asked — an E-series
      design document is not an implementation mandate.

---

## 19. Document authority

This manifest is an **index and resume point**. It is not the source of
truth for any fine-grained implementation detail, and it must not be used
as a substitute for reading the actual design document or the actual code
before acting.

**If this manifest and a referenced document disagree, the more recent,
phase-specific document and the actual code take precedence — not this
manifest.** Correct future drift in the source documents themselves, not by
patching around it here. Do not reopen previously closed acceptance work
(release gates, mutation testing, security hardening) on the strength of
anything written in this manifest alone.

---

## 20. Contradiction check (performed for this manifest)

Cross-checked against source documents for: release verdict, Foundation
maturity claims, future-phase implementation status, the C2 security gate,
migration/Cloudflare status, implemented-vs-designed distinction, and the
domain-design final verdict.

**No contradiction found.** Specifically verified:
- Every E-series document's own "Release impact" section independently
  states `FROZEN LOCAL RC REMAINS VALID` — consistent across P6B, E1A,
  E2A, E3A, C2A, E4A.
- E4A's final decision (no new Programme entity; thin optional metadata
  only) was read from its own decision register (§55) and checkpoint
  confirmation (§10), not assumed from its task brief's original candidate
  framing — this is the specific check the handoff instructions called out
  as most likely to go wrong, and it was verified directly against the
  source document's actual text (see §12 above).
- Foundation maturity: all four modules independently confirmed Level 3 in
  both `docs/implementation/ZEREN_FOUNDATION.md`'s main inventory table and
  its F7/F8/F9 superseding addendum; no document anywhere in this
  repository claims Level 4 for any module.
- C2's hard-gate wording is consistent and mutually reinforcing across
  E3A (§45/§47), C2A (§37), and E4A (§58) — all three name the same
  ordering constraint.

---

## 21. Validation performed

Documentation-only session; per the task brief, full test/build/migration/
performance/accessibility suites were **not** re-run, since no internal
contradiction was found that would require re-verification.

- `git status` — clean except for this new manifest file (see below).
- `git diff --check` — clean (no whitespace errors).

---

## Final report

**A. Repository identity** — see §1.

**B. Manifest** — `docs/project/PROJECT_FREEZE_AND_RESUME.md` created.
Purpose: single authoritative resume point for a future session with no
conversational memory. References (does not duplicate) every document in
§2.

**C. Implemented / frozen state** — see §3–§6. Current RC: a fully
self-consistent, narrower model (single-enrolment-relationship, single
educator FK, no cohorts, flat curriculum catalog) with no false capability
claims anywhere in shipped code.

**D. Designed / not implemented state** — see §7–§12. E2/E3/C2/E4 remain
design-only; E1 is the locally implemented exception and remains gated only
by this final local audit before staging migration application. E3's
shared-resource path is additionally gated on C2 (§11).

**E. Security hard gates** — C2 before any E3 shared-resource route ships,
non-negotiable (§11). C1 itself is untouched and unweakened by any design
in this arc.

**F. Migration / hosted gates** — Migration 0011's populated-database
COMMIT-time FK-rebuild failure is fully reproduced locally, and the product
owner supplied current staging evidence that 0011 is applied historical
history with clean FK/integrity checks. Migration 0016 remains unapplied and
staging application is gated on its final local audit. This manifest makes no
independent Cloudflare/Access verification claim (§14–§15).

**G. Foundation** — Pagination, Data Exchange, Test Harness, Request
Context are all Level 3 (package-ready, boundary-proven, zero second-app
proof). No inflated claim made. Reusable Auth is external/vendored/
off-limits (§6).

**H. Resume paths** — Path A's 0011 reconciliation is complete according to
supplied evidence; the current local path is the E1 0016 pre-publication
audit. E2/E3/C2/E4 remain future implementation paths; Path C remains
available — §17.

**I. Contradiction check** — none found; see §20 for what was specifically
checked and how.

**J. Release impact:**

```
NO PRODUCT/RELEASE CHANGE — DOCUMENTATION HANDOFF ONLY
```

**K. Final project status:**

```
LOCAL RC FROZEN
DOMAIN DESIGN FROZEN
E1 NEXT-VERSION IMPLEMENTED; 0016 PRE-PUBLICATION
0016 STAGING APPLICATION PENDING
```

**L. Next action:**

```
NO AUTOMATIC NEXT DEVELOPMENT PHASE.
```

The current E1 local audit is authorized and in progress; no E2/C2/E3/E4
implementation is implied. Future hosted work still requires explicit
product-owner authorization.

**M. Original freeze-manifest checklist (historical at creation; current
status is recorded above):**

- [x] No Cloudflare access performed.
- [x] No D1 access performed.
- [x] No Wrangler authentication performed.
- [x] No deployment performed.
- [x] Migration 0011 untouched.
- [x] No migration created.
- [x] No schema change.
- [x] No production code change.
- [x] No E-series implementation (E1/E2/E3/E4).
- [x] No C2 implementation.
- [x] No E5 design.
- [x] `@zeren/reusable-auth` untouched.
- [x] Zeren Foundation packages untouched.
- [x] No commit created automatically by this session — this file is left
      as an untracked, uncommitted change in the working tree for the user
      to review and commit.
