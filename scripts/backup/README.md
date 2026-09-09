# Local backup / restore runbook

Infrastructure-neutral: this is about the SQLite data itself, not
Cloudflare/D1. The same steps and reasoning apply later when pointing this
at a hosted D1 backup/restore flow — only the transport changes.

Implementation: `scripts/backup/backup-restore.mjs`. Proven end-to-end
(healthy backup, restore + application-level reads, round-trip equality,
and every failure case below) by `tests/backup-restore.test.mjs`, run as
part of `npm test`.

## What's in a backup (3.1)

- Every `tuition360_*` table at the current migration level (all 15 files
  in `migrations/`) — see `EXPECTED_TABLES` in `backup-restore.mjs`,
  captured empirically from a freshly-migrated database rather than
  hand-maintained.
- **Not included**: `@zeren/reusable-auth`'s identity tables
  (`users`/`roles`/`permissions`/`audit_events`/...) — separate migration
  set, out of scope for this local rehearsal. A production backup plan
  needs to cover both; this runbook only proves out Tuition360's own domain
  data.
- **Not included**: secrets/config (JWT signing keys, environment
  variables). Those aren't database rows and must never be treated as such.

## Recovery procedure

1. **Stop writes.** In production this means routing traffic away from the
   worker or pausing the relevant D1 binding; locally, stop whatever
   process holds the source database open for writes.
2. **Identify the source DB.** The live file (or D1 database) you're
   backing up.
3. **Create a backup** — `backupDatabase(sourceDatabase, backupPath)`.
   Uses SQLite's own `VACUUM INTO`, a single atomic statement that
   produces a complete, consistent snapshot even if other connections hold
   read locks. **Never** copy the live database file's bytes directly with
   a plain file copy — if a write is mid-flight, a byte copy can capture a
   torn, inconsistent snapshot that looks fine until you actually query it.
4. **Verify the backup** — `verifyBackup(backupPath)`. Checks, independently
   of the source connection:
   - `PRAGMA integrity_check` — page-level structural corruption
   - `PRAGMA foreign_key_check` — orphaned rows / broken references
   - every expected table is present
   - the migration-level marker table is present (catches an
     out-of-date/wrong-schema backup)
   - a row count per table
   Returns a report (`{ ok, integrityCheck, foreignKeyViolations,
   missingTables, migrationLevelOk, tableCounts }`) rather than throwing, so
   you can see exactly what's wrong.
5. **Restore to a fresh database** — `restoreBackup(backupPath, targetPath)`.
   Re-runs step 4 first and **refuses** (throws, naming the exact failure)
   rather than silently completing a partial restore. Only on success does
   it copy the verified backup file to `targetPath`.
6. **Run integrity checks again** on the restored file (`PRAGMA
   integrity_check` / `PRAGMA foreign_key_check`) — belt-and-suspenders,
   since the restore step already did this, but confirms the copy itself
   didn't introduce corruption.
7. **Run smoke/golden reads** through the real application repository
   (`D1EduTrackRepository`), not just raw SQL — read the student roster,
   curriculum/version history, reports, and reviews. This is what actually
   proves the restored data is *operational*, not just byte-identical to
   the backup.
8. **Only then** replace the active database with the restored one (or, in
   a hosted setting, cut traffic back over to it).

## Failure cases proven (3.6)

All of these produce a bounded, explicit refusal — never a silent partial
recovery:

| Case | Detected by | Test |
|---|---|---|
| Corrupted backup (torn/garbled pages) | `integrity_check` throwing or reporting non-"ok" | "a corrupted backup fails verification..." |
| Incomplete/truncated backup | `integrity_check` throwing on the truncated file | "an incomplete/truncated backup fails verification..." |
| Wrong (older) migration level | missing migration-level marker table | "a backup at the wrong (older) migration level is rejected..." |
| Missing table | table absent from `sqlite_master` | "a backup missing an expected table is rejected" |
| Foreign-key violation | `foreign_key_check` returns rows | "a foreign-key violation in the backup is caught..." |

## Round-trip equality (3.5)

`snapshotTables()` reads every authoritative table's full row set
(id-ordered) before backup and after restore; the test asserts they're
`deepEqual` — no fields are excluded, because a true backup/restore round
trip on the same schema should be exact. If a future change legitimately
needs to exclude a field (e.g. a column whose value is expected to change
on restore), document why here rather than silently loosening the
assertion.

## Regenerating `EXPECTED_TABLES`

If a migration adds, drops, or renames a `tuition360_*` table, `EXPECTED_TABLES`
in `backup-restore.mjs` needs updating — `tests/backup-restore.test.mjs`'s
last test fails loudly if it drifts out of sync, and names exactly what
changed. To regenerate by hand: apply every file in `migrations/` to a
fresh `:memory:` database and list `sqlite_master` for `type = 'table' AND
name LIKE 'tuition360_%'`.
