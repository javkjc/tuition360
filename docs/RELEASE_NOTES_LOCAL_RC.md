# Tuition360 — local release candidate notes (0.9.0-rc.1)

## What Tuition360 is

Tuition360 is an operational record system for a tuition / special-education
centre running a structured, multi-stage teaching programme. It replaces a
spreadsheet, a folder of documents, and a teacher's memory with a durable,
queryable record of one journey per student per curriculum cycle:

    Student -> Guardian -> Screening -> Recommendation -> Parent Decision
      -> Enrolment -> Lesson Delivery -> Mid-Stage Review -> Continue Lessons
      -> Final Review -> Report -> Share Report -> Next Curriculum
      -> New Enrolment -> Lesson Delivery again

Three actors are implemented: a **centre administrator** (full operational
and curriculum-authoring access, plus student reassignment), a
**teacher/centre staff member** (the day-to-day journey — screening,
lessons, reviews, reports, sharing), and a **parent/guardian** (a
token-scoped, read-only view of one report, with a single decision to
record — no account, no login).

## Notable capabilities

- **Versioned curricula**: a curriculum revises through draft → published →
  archived states; an in-progress enrolment stays pinned to the exact
  version it started against, so revising a curriculum never corrupts a
  student's in-flight delivery.
- **Immutable, versioned reports**: a report that has already gone to a
  parent stays exactly what was sent; a correction creates a new version
  rather than editing history.
- **Guardian report sharing**: create/resend/revoke, mandatory expiry, and
  public single-token consumption — no parent account required.
- **Take-home notes**: optional, staff-authored guidance attached to a
  delivered lesson — explicitly not a graded assignment or submission
  workflow.
- **Next-curriculum re-enrolment**: a completed curriculum can chain into a
  new enrolment against a new curriculum, with provenance back to the
  finalizing review and report preserved.
- **Two runtime modes on one codebase**: a backend-free Portfolio demo
  mode (deterministic seed data, resettable, no external services) and a
  production mode (Cloudflare Worker + D1 + `@zeren/reusable-auth`
  RBAC/audit) driven by the identical domain service and UI — no screen
  selects a database technology.
- **CSV/XLSX/JSON import-export** with formula-injection, XLSX-safety, and
  prototype-pollution defenses built in and regression-tested.

## Quality evidence (this P7 local release gate, 2026-09-24)

This section is a point-in-time P7 record. Subsequent N2.1 evidence on
2026-09-27 supersedes its current-count and migration-sequencing summary:
0011 is published historical migration history, the product owner supplied
staging reconciliation evidence on 2026-09-26, and E1 migration 0016 is
locally implemented but remains unapplied remotely pending its final staging
gate.

- `npm test`: **742/742 passing**, both in the working tree and in an
  independently cloned, dependency-fresh checkout of the same commit.
- Clean-clone reproduction: `npm ci`, `npm test`, `npm run build`,
  `npm run build:demo`, `npx tsc --noEmit`, and `npm run lint` all pass
  from a disposable clone with no carried-over `node_modules`, build
  output, local database, or `.env` — no symlinks, no developer-machine
  absolute paths, no undocumented dependency on the working tree.
- `npx tsc --noEmit`: clean. `npm run lint`: 0 errors (2 pre-existing
  warnings confined to the generated `worker-configuration.d.ts`, not
  source). `npm audit --omit=dev`: 0 vulnerabilities. `git diff --check`:
  clean.
- Local migration bootstrap (empty SQLite DB → full 0001–0015 chain):
  clean schema, `PRAGMA foreign_key_check` and `PRAGMA integrity_check`
  both clean. This proves empty-DB-to-current-schema only — see the known
  hosted limitation below for the separate historical-upgrade question.
- Historical migration-upgrade fixtures (`tests/h2-migration-upgrade-*`):
  22/22 passing, correctly reproducing the known, already-documented
  migration 0011 issue on populated pre-0011 databases (see below) as
  expected behavior, not a regression.
- Full golden journey, backup/restore rehearsal, permission-matrix
  acceptance (Admin/Teacher/unauthorized across every module), data
  integrity checks, package-boundary isolation tests for all four Zeren
  Foundation packages, and the named release-gate regression suite
  (enrolment-status bypass, seed-independent recommendation, report-share
  domain protection, IDOR, curriculum immutability, final-review
  completion authority, next-curriculum idempotence, report-version
  immutability, revoked/expired share behavior, CSV/XLSX/JSON injection
  defenses, request-context redaction, production-bundle isolation) all
  pass.

## Meaningful bugs caught during acceptance (told straight)

Two severity-A defects were found during an earlier operational-acceptance
pass (P4/P5) — not during this P7 re-verification, which found none new:

1. **Enrolment lifecycle bypass** — a generic status-edit path let staff
   push an enrolment straight to `in_progress`, skipping lesson/review
   scaffolding and leaving it stuck with no lessons and no review
   schedule. Fixed; now pinned by a release-gate regression test.
2. **Seed-dependent curriculum recommendation** — the tier → curriculum
   mapping resolved three hardcoded demo curriculum IDs instead of
   resolving by tier + published status, so a real centre's own curricula
   could never be recommended. Fixed; now pinned by regression + adversarial
   non-seed fixture coverage.

Full detail: `docs/QUALITY_EVIDENCE.md`.

## Known hosted limitations (deliberately deferred, not attempted)

Nothing below has been verified, deployed, or tested against live
infrastructure from this repository's own sessions. All are tracked in
`docs/product/RISKS.md` and `docs/ACCEPTED_DEBT_REGISTER.md` §B:

- **Migration 0011 hosted status** is reconciled by the product owner's
  supplied 2026-09-26 staging evidence: it is applied published historical
  migration history and must remain untouched. The local populated-upgrade
  reproduction remains historical forensic evidence, not a reason to rewrite
  0011. E1 migration 0016 is still unapplied remotely and is the subject of
  the current local pre-publication gate.
- **Cloudflare Access** has never been verified live from this repository.
  An isolated staging Worker/D1 rehearsal was performed once
  (2026-09-10), without live Access verification.
- **Hosted concurrency, hosted logs/observability, hosted backup/recovery,
  and real browser/network behavior** against production infrastructure
  are all unverified from any local or sandboxed session.

## Future direction (not a commitment)

Documented as deliberate current scope boundaries, not defects
(`docs/product/DECISIONS.md`): more flexible enrolment relationships across
a longer-lived programme membership; staff-to-student assignment scoping
beyond centre-wide teacher permissions; cohort/group lesson delivery;
multi-branch/multi-tenant configuration. None of these are designed or
scheduled — they are named here as directions a future scoping session
could consider, not as promised delivery.

## Version

`0.9.0-rc.1`, unchanged by this gate — see `docs/product/DECISIONS.md`
("Release-candidate identity retained at 0.9.0-rc.1") and the P7 report's
version-decision section for the reasoning.
