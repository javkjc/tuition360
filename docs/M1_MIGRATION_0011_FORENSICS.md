# M1 — Migration 0011 Forensics & Repair Design

Status: **historical forensics and design complete; no authoritative migration
file changed.** `migrations/0011_student_guardian_field_limits.sql` is untouched
and remains published historical migration history. The product owner supplied
current staging reconciliation evidence on 2026-09-26: 0011 is applied,
`PRAGMA foreign_key_check` is empty, `PRAGMA quick_check` is `ok`, and the
pre-E1 enrolments schema is present. Migration 0016 is a separate, unpublished
local migration pending its final pre-publication audit.

The forensic reproductions and decision matrix below remain historical evidence;
they are not a request to rewrite 0011. This document does not independently
query Cloudflare or claim hosted or production verification.

This document's original session could not observe M5's database state and did
not attempt to (no live D1, no Cloudflare contact — see repository-level
constraints). Section 5 (the decision matrix) remains the historical
deliverable; everything before it is the evidence that matrix rests on.

---

## 1.1 — Reproducing the failure

Reproduced with real SQLite (`node:sqlite`'s `DatabaseSync`, in-memory
databases), not just read from the SQL text. All reproductions live in the
test suite so they stay runnable and re-verifiable:

- `tests/h2-migration-upgrade-0011-fk-rebuild-bug.test.mjs` — the standalone
  minimal 2-table repro (schema-agnostic) plus the full-schema repro using
  this repo's actual migrations 0001-0010 and a single ordinary enrolment row.
- `tests/h2-migration-upgrade-a-normalized.test.mjs`,
  `-b-pre-review-report.test.mjs`, `-c-pre-next-curriculum.test.mjs` — richer
  populated historical fixtures (screening results, reports, parent access,
  next-curriculum provenance) that independently hit the identical failure.
- `tests/h2-migration-upgrade-d-pre-take-home-note.test.mjs` and
  `-e-recent-pre-rc.test.mjs` — populated fixtures seeded via the SAME order
  this repo's own test suite always used before H2 (apply all migrations to
  an EMPTY db, seed afterward) — these do **not** hit the bug, which is
  itself evidence (see 1.2, "why fresh databases don't expose this").
- `tests/h2-migration-upgrade-failure-safety.test.mjs` — confirms a
  *different*, correctly-firing guard (the field-length CHECK) is not
  confused with this bug.

Covering the task's four requested database shapes:

| Fixture | Shape |
|---|---|
| A. empty/pre-0011 | `newDatabase()` + `applyMigrationRange(0, N)` with no seed rows — exercised implicitly by every fixture's "before seeding" state, and explicitly by the "0011 succeeds when applied to an EMPTY database" test in the bug-repro file. |
| B. populated/pre-0011 with realistic FK references | the bug-repro file's second test: school, staff, student, curriculum definition/version, one enrolment. |
| C. populated with multiple dependent rows | fixtures A/B/C: students, guardians, student_guardians, curriculum defs/versions, assessment sessions, screening results, enrolments, report_versions, parent_report_access, parent_decisions, activity_records — 6+ tables holding live FKs into students/guardians simultaneously. |
| D. edge case with students/guardians referenced across all relevant tables | fixture A specifically (`tests/h2-migration-upgrade-a-normalized.test.mjs`) — the richest fixture, now also used as the Option A regression proof (see 1.6). |

### What was recorded

- **Exact statement where failure surfaces:** not any individual `DROP TABLE`
  or `CREATE TABLE` statement — the error is raised at the explicit `COMMIT`
  that closes the migration's transaction. Every DDL/DML statement inside the
  migration executes without error; `COMMIT` alone throws.
- **SQLite error:** `FOREIGN KEY constraint failed` (`code: 'ERR_SQLITE_ERROR'`).
- **Transaction state:** the migration-application wrapper used throughout
  this repo's migration tests (`applyMigration` in
  `tests/h2-migration-shared.mjs`) issues `ROLLBACK` on any thrown error, and
  every fixture test confirms afterward that schema and row counts are
  byte-for-byte what they were before the attempt — `tuition360_students`
  still exists (not `tuition360_students_v2`), every table's row count is
  unchanged, `PRAGMA integrity_check` is `["ok"]`, `PRAGMA foreign_key_check`
  is `[]`. **No partial state survives** under this transaction model (see
  the important caveat about this in 1.4 and the decision matrix).
- **FK behavior before/during/after:** `PRAGMA foreign_key_check` reports
  zero violations immediately *before* 0011 runs, and zero violations
  immediately *after* the rejected `COMMIT` (post-rollback). The data is
  fully relationally consistent at every observable point — the failure is
  not a data problem.

## 1.2 — Root cause

**Tables rebuilt:** `tuition360_students`, `tuition360_guardians` (via
`CREATE TABLE ..._v2`, `INSERT ... SELECT * FROM original`, `DROP TABLE
original`, `ALTER TABLE ..._v2 RENAME TO original`).

**Foreign keys pointing at them:** effectively most of the schema —
`tuition360_enrolments.student_id`, `tuition360_assessment_sessions.student_id`,
`tuition360_report_versions.student_id`, `tuition360_parent_report_access.
{student_id,guardian_id}`, `tuition360_parent_decisions.{student_id,
guardian_id}`, `tuition360_screening_results.student_id` (composite, via
assessment_sessions), `tuition360_student_guardians.{student_id,guardian_id}`,
`tuition360_guardians.student_id` (guardians also self-references students),
`tuition360_activity_records` (soft reference, no enforced FK), lesson/
take-home tables added by later migrations. `tuition360_students` and
`tuition360_guardians` are two of the most heavily-referenced parent tables
in the entire schema.

**PRAGMA currently used:** `PRAGMA foreign_keys = ON; PRAGMA
defer_foreign_keys = ON;` at the top of the file, for the whole migration.

**Why that PRAGMA is insufficient for this rebuild pattern:** confirmed
experimentally (see the header comment of
`tests/fixtures/0011-corrected-proposal.sql` for the full experiment log).
With FK enforcement and deferred checking both on, `DROP TABLE
tuition360_students` does not merely remove the table — every row elsewhere
in the database that currently satisfies a foreign key by referencing a row
in `tuition360_students` gets counted as "no longer satisfied" the instant
that specific table object is dropped, and that count is **not reconciled**
by a same-named, same-data table reappearing later via `RENAME`. This was
verified precisely: a bare `RENAME` (with no subsequent `DROP` of the
renamed-away original) always commits cleanly, no matter what else changes;
a `DROP` of that renamed-away original **always** fails to commit, even when
`PRAGMA legacy_alter_table = ON` is also set (which stops *other* tables'
`FOREIGN KEY` clause *text* from being rewritten on rename, but does not
change which underlying table object an already-existing child row's
constraint is bound to). This means the bug is not fixable by choosing a
different rename strategy alone — it is inherent to dropping a table with
live incoming references while `foreign_keys=ON`, no matter how the
replacement is swapped into place.

**Why the failure appears at COMMIT:** `defer_foreign_keys = ON` moves FK
violation detection from "immediately, per-statement" to "once, at COMMIT,
by consulting an accumulated per-transaction counter." The counter is what's
wrong (see above), and it is only consulted when the transaction actually
tries to close.

**Why fresh databases don't expose this:** an empty (or students/guardians-
only) database has zero rows anywhere holding a live FK into
`tuition360_students`/`tuition360_guardians` at the moment 0011 runs, so the
DROP has nothing to "orphan" — the counter never moves, and COMMIT succeeds.
Every pre-H2 test in this repo (`tests/staff-identity.test.mjs`,
`tests/t11-golden-journey.test.mjs`, `tests/dashboard-activity-bounded.test.mjs`,
etc.) applies **all** migrations to a fresh database and only seeds data
through the application/repository layer *afterward* — so 0011 had never
once been exercised, in this repo's own test history, against a database
that already carried historical data at the point 0011 itself runs.

**Why populated historical DBs do:** exactly the inverse — any real
production-shaped database being upgraded in place has, by definition, other
tables (enrolments, sessions, reports, ...) already holding live references
into students/guardians by the time it reaches 0011 in sequence. That's not
an edge case for a real upgrade; it's the normal case.

## 1.3 — Option A: corrected historical 0011 (design + proposal, NOT applied)

Prepared as a fixture, **not** written into `migrations/0011...sql`:
`tests/fixtures/0011-corrected-proposal.sql` (full rationale and the
experiment log live in that file's header comment). Regression proof:
`tests/h2-migration-upgrade-0011-corrected-proposal.test.mjs`, plus a fourth
test appended to `tests/h2-migration-upgrade-a-normalized.test.mjs` that
carries this repo's own richest H2 fixture all the way through to HEAD
(migration 0015) using the proposal in place of the authoritative 0011.

**The fix:** disable FK enforcement for the structural rebuild
(`PRAGMA foreign_keys = OFF`) instead of leaving it on with deferred
checking, exactly matching SQLite's own documented procedure for "Making
Other Kinds Of Table Schema Changes"
(https://www.sqlite.org/lang_altertable.html, step 1). Every other line of
the migration — both `_v2`-swap rebuild blocks, the field-length poison-pill
guard, the post-rebuild `pragma_foreign_key_check` poison-pill guard — is
byte-for-byte identical to the authoritative file. Safety is not weakened:
the `pragma_foreign_key_check` scan is a real, static, full-database check
independent of the enforcement pragma, and it still runs, still aborts the
transaction loudly on any genuine violation.

**Non-obvious complication, load-bearing for the decision matrix:**
`PRAGMA foreign_keys` is a documented no-op while a transaction is already
open (SQLite only allows enabling/disabling FK enforcement with no pending
`BEGIN`). Every migration-application path this repo's test suite currently
exercises wraps each migration *file* in an externally-managed
`BEGIN...COMMIT`. A same-text `PRAGMA foreign_keys = OFF` inserted where the
authoritative 0011 currently opens would therefore be **silently ignored**
under that model — proven by first attempting exactly that naive fix and
watching it still fail identically. The proposal is instead
**self-transactional**: it opens `PRAGMA foreign_keys = OFF; BEGIN;` itself
and closes with `COMMIT; PRAGMA foreign_keys = ON;`, and must be applied to
a connection that has **not** already opened an outer transaction (default
autocommit mode) — proven to work under exactly that application model in
`tests/h2-migration-upgrade-0011-corrected-proposal.test.mjs`.

**This is the single most important open question for the decision matrix**:
this session cannot verify whether Cloudflare D1's real
`wrangler d1 migrations apply` applies each file inside its own pre-opened
transaction (in which case the proposal's self-managed `BEGIN/COMMIT` is
exactly right and required) or in autocommit/statement-batch mode (in which
case a simpler same-shape-as-today fix might also work, or might need
adjusting the other way). **Confirming this against real infrastructure is
required evidence before adopting Option A as migrations/0011's replacement
body** — see the decision matrix.

**Proof obtained (all via real SQLite, no live D1):**
- Applying the proposal to the exact populated database that trips the
  authoritative 0011 succeeds; `PRAGMA foreign_key_check` / `integrity_check`
  clean afterward; the pre-existing student id, enrolment id, and the FK
  linking them are all preserved unchanged (not merely "same row count").
- The field-length guard is not weakened: a database with a pre-existing,
  over-limit student name is still rejected (loudly, atomically) by the
  proposal, identically to what the authoritative migration's intent is.
- The full chain (0001-0010 authoritative → corrected-0011-proposal →
  0012-0015 authoritative) reaches HEAD schema cleanly from populated
  pre-0011 data, including this repo's richest H2 fixture (six-plus tables
  holding live FKs into students/guardians simultaneously).

## 1.4 — Option B: forward repair feasibility

A forward migration (a new file, e.g. `0016_...sql`, applied *after* 0011 in
sequence) can only repair state that is **structurally present** to operate
on. That constrains it sharply by which of the five states (see 1.5) it's
being asked to fix:

- **0011 never applied, or attempted and failed (rolled back):** a forward
  migration is the *wrong tool* — there is nothing forward-repairable,
  because 0011 itself never took effect; the schema is still whatever it was
  at 0010. What's needed is Option A (a corrected 0011, or a corrected
  migration that does what 0011 was supposed to do) actually running, not a
  repair *after* it. **A forward migration cannot rescue a database where
  0011 itself cannot commit — confirmed explicitly, this is not a case a
  forward-repair file could paper over, because the transactional failure
  mode this session observed (atomic rollback) leaves nothing for a forward
  migration to find or fix.**
- **0011 applied successfully to an empty/disposable database:** no repair
  needed at all — the schema already has the correct CHECK constraints and
  correct data (there was no data to lose). A forward migration here would
  be a no-op; running one anyway is harmless but pointless.
- **0011 applied successfully to a populated database:** per the root cause
  above, this is only reachable if, at the moment 0011 ran, *no* other table
  held a live FK into students/guardians yet (e.g. an early/thin database
  with schools+staff+students but not yet any enrolments) — 0011 succeeding
  against a rich populated database as this task defines "populated" is not
  possible under the current authoritative file. If this state is confirmed,
  again no repair is needed — the schema is already correct.
- **0011 attempted and failed:** per 1.1, the transaction model this session
  observed leaves the database in its exact pre-0011 state (atomic
  rollback) — not a "partially/incorrectly transformed schema." **If that
  transaction model is what D1 actually used, there is no forward-repairable
  partial state to find; the correct action is re-running a corrected
  migration, not forward-patching a half-applied one.** The important
  caveat: this session cannot confirm D1 uses the same atomic
  BEGIN/COMMIT/ROLLBACK model this SQLite-based test harness uses. If D1
  instead applies migration files as a sequence of separately-committed
  statements (no outer transaction), a failure partway through 0011 *could*
  leave partial state — e.g. `tuition360_students_v2` present alongside a
  dropped original, or one of the two tables (students) rebuilt and the
  other (guardians) not. A forward migration *could* repair specific,
  identifiable partial states like that (detect `tuition360_students_v2`
  existing and finish the rename; detect students rebuilt but guardians not,
  and finish guardians) — but only once the actual partial state is known,
  not speculatively.
- **Migration state cannot be confidently established:** a forward migration
  is never safe to write blind here — any forward migration necessarily
  assumes a specific starting schema shape to alter, and guessing wrong risks
  actively corrupting a database that was actually fine, or silently no-op'ing
  past a database that actually needs repair.

**Conclusion:** Option B is only sound once the actual state is known, and
in the states that *are* somewhat predictable (never applied / cleanly
rolled back / applied to empty), a forward migration is either the wrong
tool or unnecessary. No forward-repair production migration has been written
this session — see the decision matrix for exactly what evidence unlocks
writing one.

## 1.5 — Decision matrix (the deliverable)

**Ground rule applied throughout:** wherever the evidence is ambiguous, or
M5's actual state cannot be directly observed, the recommended action is to
gather more evidence before acting — never a guess. Two machines sharing one
migration history is exactly the kind of shared, hard-to-reverse state where
a wrong guess (editing history that's already been applied elsewhere, or
skipping a repair a database still needs) can silently diverge or corrupt
that history in a way that's very hard to detect after the fact, let alone
undo.

| Case | Recommended action | Editing historical 0011 safe? | Forward migration required? | Reset/rebuild acceptable? | Evidence needed before acting |
|---|---|---|---|---|---|
| **1. 0011 never applied anywhere persistent** | Safe to proceed with Option A: edit `migrations/0011...sql` in place to the corrected body (or an equivalent), since nothing has ever depended on its current (buggy) text. Still confirm the D1-transaction-model open question (1.3) before finalizing the exact PRAGMA/transaction shape. | **Yes** — no persistent database has ever run it, so there is no divergence risk from changing its history. | No. | N/A — no data to lose. | Confirm "never applied" means never applied to *any* persistent D1 database reachable from either machine, not just "M5's current primary DB" — check any staging/preview D1 bindings too. |
| **2. 0011 applied only to a disposable empty/staging DB** | Safe to proceed with Option A (edit historical 0011), then re-run migrations against that disposable DB (or discard and recreate it — it's disposable by definition). | **Yes**, with the same caveat as Case 1 — a disposable DB isn't a divergence risk once it's rebuilt from the corrected history. | No. | **Yes** — explicitly acceptable since the DB is disposable/staging by definition. | Confirm the DB is genuinely disposable (no data anyone depends on) and that "empty" really means no rows in any FK-holding table, not just "looks empty" — an empty-looking DB that already has e.g. school/staff rows without enrolments could still be a Case 3 in disguise. |
| **3. 0011 successfully applied to a populated persistent DB** | **Do not edit historical 0011.** The schema on that DB already reflects 0011 having run; rewriting migration history now would desync a DB that thinks it's already at 0011 from a fresh DB applying a *different* 0011 text — exactly the "diverged migration history across two machines" risk this task was warned about. If any repair is still needed there (per 1.4, likely none, since a genuinely populated-with-cross-references DB should not have been *able* to reach this state under the current buggy text — see the evidence column), design it as a **new forward migration**, never a historical edit. | **No.** | **Only if evidence shows the applied schema is actually incomplete/incorrect** (e.g. missing the CHECK constraints 0011 was meant to add) — otherwise no repair needed at all. | No — this is populated, persistent data. | Get the exact schema of `tuition360_students`/`tuition360_guardians` from that DB (e.g. `SELECT sql FROM sqlite_master WHERE name IN (...)`) and confirm the CHECK constraints are present and correct, AND confirm — per the root-cause finding in 1.2 — that this DB genuinely had no live cross-table FK references into students/guardians at the moment 0011 ran (otherwise "successfully applied" is inconsistent with everything reproduced in 1.1, and that inconsistency itself needs explaining before trusting this case's label). |
| **4. 0011 attempted and failed** | **Do not edit historical 0011 yet.** First confirm which failure-state model actually applies (see evidence column) — this determines whether the fix is "replace 0011's text and re-run" (if the failure left the DB at its pre-0011 state, per 1.1's atomic-rollback finding) or "write a targeted forward repair for a specific partial state" (if D1's real behavior differs from this session's SQLite-based model, per 1.4's caveat). Only after that's confirmed, apply Option A (if clean rollback) or a bespoke forward migration (if partial state is confirmed and its exact shape is known). | **Only if confirmed the failure left the DB at its exact pre-0011 schema** (no `tuition360_students_v2`, no half-rebuilt guardians) — otherwise no. | **Only if confirmed partial state exists** — and only after that state's exact shape is known. | No. | Query that DB directly: does `tuition360_students_v2` or `tuition360_guardians_v2` exist (`SELECT name FROM sqlite_master WHERE name LIKE '%_v2'`)? Does `tuition360_students` have the 0011 CHECK constraints, the pre-0011 shape, or something in between? Run `PRAGMA foreign_key_check` and `PRAGMA integrity_check` directly against it before touching anything. |
| **5. Migration state cannot be confidently established** | **Gather more evidence before acting — full stop.** This is the explicit fallback for every ambiguous reading above, and the default whenever M5's actual state can't be directly queried. Do not guess based on "most likely" scenarios; do not default to either editing history or writing a forward migration. | **No — unknown, so assume no until proven otherwise.** | **Unknown — do not write one speculatively.** | **No.** | At minimum: (a) direct read access to M5's D1 database (or a fresh export/backup of it) to run the same `sqlite_master` / `foreign_key_check` / `integrity_check` queries used in Cases 3-4 above; (b) M5's own migration-application logs or history table (D1/wrangler track applied migrations — check that record first, it may resolve this without needing a live query at all); (c) confirmation of which transaction model D1's `wrangler d1 migrations apply` actually uses for file application (resolves the Option A open question from 1.3 regardless of which case turns out to apply). |

**What must NOT be changed until M5 is checked, regardless of case:**
`migrations/0011_student_guardian_field_limits.sql` itself. This session did
not modify it, and per the matrix above, at least Cases 3, 4, and 5 actively
require it stay unmodified until specific evidence is gathered — only Cases
1 and 2 clear it for editing, and even those still depend on confirming the
D1 transaction-model question from 1.3 first.

## 1.6 — Upgrade regression test

`tests/h2-migration-upgrade-0011-corrected-proposal.test.mjs` (3 tests) and
the fourth test appended to `tests/h2-migration-upgrade-a-normalized.test.mjs`
prove the Option A proposal works from populated historical data, without
weakening any guarantee the authoritative migration enforces (the
oversized-data rejection test in the corrected-proposal file exists
specifically to prove that). These tests exercise the proposal fixture, not
the authoritative migration file, so they remain meaningful regardless of
which decision-matrix case eventually applies, and regardless of whether or
when `migrations/0011...sql` itself is ever edited.
