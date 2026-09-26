# Tuition360 — case study

## 1. Problem

A tuition / special-education centre running a structured, multi-stage
programme (screen a student, recommend a curriculum, deliver it lesson by
lesson, review progress, report to parents, and often repeat with a next
curriculum) needs that whole journey to be a durable, queryable record —
not a spreadsheet, a folder of documents, and a teacher's memory. Two
requirements make this harder than a simple CRUD app: the record has to
stay *historically true* even as curricula and rubrics change over time,
and a report that has already gone to a parent has to remain exactly what
was sent, even after a correction.

## 2. Users

Three implemented actors, in `docs/product/PRODUCT.md` detail:

- **Centre administrator** — full operational and curriculum-authoring
  access, plus the one privileged action ordinary teachers cannot take
  (reassigning a student to a different teacher).
- **Teacher / centre staff** — runs the day-to-day journey: screening,
  lessons, reviews, reports, sharing.
- **Parent / guardian** — a single, token-scoped, read-only view of one
  report, with the ability to record one decision against it. No account,
  no login.

## 3. Operational journey

    Student -> Guardian -> Screening -> Recommendation -> Parent Decision
      -> Enrolment -> Lesson Delivery -> Mid-Stage Review -> Continue Lessons
      -> Final Review -> Report -> Share Report -> Next Curriculum
      -> New Enrolment -> Lesson Delivery again

Full detail and terminology in `docs/product/PRODUCT.md`.

## 4. Key constraints

- No live Cloudflare infrastructure from this repository's own sessions —
  everything is built, tested, and locally/staging-rehearsed, never
  deployed to production from here.
- A frozen decision on `migrations/0011...sql` pending an external
  machine's (M5) actual applied-migration state — see §12.
- `@zeren/reusable-auth` is a vendored dependency, not something this
  codebase reimplements or modifies — identity, RBAC, audit, and security
  headers are entirely out of this application's own source.

## 5. Product decisions

The full register, each traced to a real commit/test/finding, is in
`docs/product/DECISIONS.md`. The shape worth calling out here: almost every
non-obvious decision in this product exists to protect one property —
**a historical record does not change retroactively**. Versioned curricula,
pinned enrolment versions, immutable report snapshots, and "next curriculum
creates a new enrolment rather than editing the old one" are all the same
underlying commitment, applied to four different parts of the domain.

## 6. Domain model

`Student` / `Guardian` (many-to-many via `student_guardians`) →
`AssessmentSession` (screening/review, scored against a pinned
`AssessmentVersion`/`RubricVersion`) → `Enrolment` (pinned to one
`CurriculumVersion`) → `LessonSession` (delivery record, bound to one
`LessonTemplate`) → `Review` → `ReportVersion` → `ReportShare` →
`ParentDecision`. Full glossary with lifecycle notes:
`docs/product/PRODUCT.md` §4.

## 7. Important trade-offs

Selected examples (full list: `docs/product/DECISIONS.md`):

- **Read-only parent share link, not a parent account** — trades
  self-service history/multi-device access for not having to build and
  secure a second identity system for a low-frequency interaction.
- **New enrolment per curriculum cycle, not a mutable "current curriculum"
  pointer** — trades a slightly larger enrolment table for guaranteeing
  every past curriculum's history stays intact and independently
  auditable.
- **Permission-level, not assignment-level, teacher access** — an
  explicitly *open*, not resolved, trade-off: broader visibility today,
  deliberately left for real per-centre discovery rather than guessed at.

## 8. UX approach

A calm, dense operations workspace (navy rail, white workspace,
teal-reserved-for-earned-progress — see `DESIGN.md`) built for a teacher
doing this work daily, not a marketing surface. The same shared
`EduTrackService`/repository contracts drive both the demo and the
Cloudflare Worker production paths, so the UI never has to know or care
which storage adapter it's running against (`docs/ARCHITECTURE.md`).

## 9. Security / data integrity considerations

- Identity, RBAC, audit, and security headers are owned entirely by the
  vendored `@zeren/reusable-auth` package (`docs/AUTH_INTEGRATION.md`);
  Tuition360 supplies only its permission manifest and a narrow adapter.
- Every mutating route requires a specific resource-manage permission plus
  the reusable same-origin check (`docs/API_PERMISSIONS.md`).
- Business mutations and their required audit event commit in one D1 batch
  — a failed batch rolls back both (`docs/DOMAIN_INVARIANTS.md`).
- The parent-report boundary is a separate trust model entirely: a hashed,
  expiring, revocable bearer token, never Access-authenticated, resolving
  only the fields a guardian is meant to see.
- Adversarial/IDOR testing exists and is mutation-confirmed real (M11/M12
  in `docs/M3_MUTATION_TESTING_REPORT.md`, run against real HTTP + real JWT
  + real SQLite, not just in-memory unit tests).

## 10. Performance / scalability decisions

A full-collection-scan list-route pattern was identified, quantified
(128ms median / 10.5MB payload at an 800-student synthetic dataset), and
replaced with real server-side cursor pagination across students,
enrolments, reviews, reports, and lessons — including a fuzz-tested
ordering contract and a mutation-confirmed real-SQL ordering-tiebreak fix.
See `docs/product/DECISIONS.md`, "server-side pagination strategy."

## 11. Testing / quality strategy

See `docs/QUALITY_EVIDENCE.md` for the full summary. In short: domain/API
unit tests per major capability, real-SQLite integration tests for the D1
repository path, property/fuzz tests for scoring/pagination/lifecycle
rules, a 16-mutant targeted mutation-testing pass across the highest-risk
authorization/immutability/idempotence rules (2 real gaps found and
closed), a golden-journey end-to-end test, migration-upgrade forensics with
real reproduced failures (not just read from SQL text), backup/restore
rehearsal, and accessibility/build-reproducibility checks.

A later operational-acceptance pass — walking every journey and persona as
a real user rather than re-running existing unit tests — found and fixed
two severity-A defects that had survived every round of testing up to that
point (an enrolment-lifecycle bypass through a generic edit field, and a
curriculum recommendation hardcoded to seed IDs), each now pinned by a
release-gate regression test. See `docs/QUALITY_EVIDENCE.md`, "PRODUCT
CORRECTNESS," for the full account.

## 12. Current release status

This section is a historical pre-reconciliation snapshot. The product owner
supplied current staging evidence on 2026-09-26 after this case study was
written: 0011 is published historical migration history and its reconciliation
is closed; E1 migration 0016 remains unapplied remotely pending its final
local pre-publication gate. See `docs/product/RISKS.md` for current status.

Quoted directly from the sources that already established this wording,
per this repository's standing rule against re-deriving release-status
language — full detail and exact quotes: `docs/product/RISKS.md`.

- **Local hardening is extensively verified**: golden journey, adversarial/
  security testing, concurrency/idempotence, load profiling, soak/failure
  injection, migration-upgrade testing, backup/restore rehearsal,
  property/fuzz testing, and mutation-strength verification are all
  implemented and passing locally (`docs/RELEASE_RC1.md`,
  `docs/M3_MUTATION_TESTING_REPORT.md`).
- **Migration 0011's repair decision remains pending M5's state** — "no
  authoritative migration file changed," and the file "must NOT be changed
  until M5 is checked" (`docs/M1_MIGRATION_0011_FORENSICS.md`).
- **Real Cloudflare staging/production has not been reconciled from this
  repository state** — "This RC1 has not been verified against live
  Cloudflare infrastructure" (`docs/RELEASE_RC1.md` §3).

**Tuition360 is therefore not production-proven yet.** It is a mature,
locally- and staging-rehearsed product with two specific, named,
outstanding gates.

## 13. Known limitations

- Teacher access is centre-wide by permission, not assignment-scoped — an
  open product decision, not a bug (`docs/product/DECISIONS.md`).
- D1's `PRAGMA integrity_check` is unavailable against real D1
  (`SQLITE_AUTH`); FK integrity is independently confirmed via
  `pragma_foreign_key_check`, which D1 does authorize.
- Mutation-testing coverage is a sampled signal across ~16 targeted rules,
  not full coverage of the codebase (`docs/M3_MUTATION_TESTING_REPORT.md`).
- See `docs/product/RISKS.md` for the complete, classified register.

## 14. What would be needed for a real implementation

1. Resolve the migration 0011 decision once M5's actual state is known
   (`docs/M1_MIGRATION_0011_FORENSICS.md`'s decision matrix already covers
   every case).
2. Complete authenticated Cloudflare Access verification and the remaining
   staging checklist items in `docs/RELEASE_RC1.md` §6.
3. Run centre discovery (`docs/implementation/ONBOARDING_PLAYBOOK.md`) and
   resolve the teacher-scope open decision with the actual centre before
   go-live.
4. Load the centre's real curriculum/assessment/rubric content and staff
   roster (`docs/implementation/ONBOARDING_PLAYBOOK.md` §3).
5. Run the UAT pack (`docs/implementation/UAT_PACK.md`) against the
   centre's own data before any real student data is entered.
