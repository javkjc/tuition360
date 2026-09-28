# Tuition360 — accepted debt register

Authoritative register of everything intentionally left open at the P7
local release gate. Each item below is either (A) something that would
block a *local* release candidate, (B) something only real hosted
infrastructure can close, (C) a deliberate product-scope boundary rather
than a defect, (D) foundation-package evolution waiting on a second real
consumer, or (E) low-priority UX polish. Nothing here is a surprise — every
item traces to an existing, sourced document; this register just collects
them in one place with a single classification.

This register does not replace `docs/product/RISKS.md` (the classified
risks/assumptions/open-decisions register) or `docs/M1_MIGRATION_0011_FORENSICS.md`
(the migration 0011 investigation). It cross-references them.

---

## A. Local RC blockers

**Empty.** The P7 local release gate re-verification (2026-09-24) found no
open local blocker. N2.1's 756/756 result (focused E1 coverage 13/13) is
retained as a point-in-time record. The 2026-09-28 linked-screening lineage
guard correction pass is the current local E1 validation record: 771/771 tests
(739 core plus 32 rendered), focused E1 coverage 28/28, T2 API/domain/remote-
storage/integrity coverage 48/48, H2 migration matrix 22/22, zero skips, and
771/771 again from an exact-candidate disposable clean worktree. The clean and populated
migration paths, including the corrected tracked H2-A historical
screening-provenance fixture, passed with clean
foreign-key and quick checks. TypeScript and production build passed; lint
reported 0 errors and 2 pre-existing generated-file warnings; production
dependency audit found 0 vulnerabilities. This is local validation only:
0016 remains unpublished, and hosted/production verification has not occurred.
The P7
validation also passed `npm run build`,
`npm run build:demo`, `npx tsc --noEmit`, and `npm run lint` are all clean
(lint: 0 errors, 2 pre-existing warnings confined to the generated
`worker-configuration.d.ts`), `npm audit --omit=dev` is 0 vulnerabilities,
and every release-gate regression test named in the P7 task brief passed.
See `docs/QUALITY_EVIDENCE.md` and the P7 report for the separate point-in-time
release-gate evidence.

## B. Hosted/staging gates and historical migration context

The 0011 reconciliation is closed for current staging sequencing according to
the product owner's supplied evidence. The remaining hosted gates below
require live Cloudflare/D1/Access contact, which this project's standing
constraints exclude from every local session including this one.

1. **Closed 0011 historical context** — `migrations/0011_student_guardian_field_limits.sql`
   has a known, reproduced local SQLite failure when applied to a populated
   pre-0011 database (not an empty one): a same-connection DROP TABLE +
   RENAME rebuild trips SQLite's deferred foreign-key counter, even for fully
   consistent data. This remains documented in
   `docs/M1_MIGRATION_0011_FORENSICS.md` and the historical fixture suite.
   The product owner supplied current staging evidence on 2026-09-26 that
   0011 is already applied published history with clean checks. Therefore
   0011 is closed as a reconciliation item, remains untouched, and is not a
   reason to block E1's unpublished 0016 local gate. This register makes no
   independent claim about live D1 transaction behavior.
2. **Cloudflare Access real behavior** — authenticated route verification
   against live Cloudflare Access has never been performed from this
   repository's own sessions. An isolated staging Worker/D1 rehearsal was
   performed once (2026-09-10, `docs/RELEASE_RC1.md`), but that did not
   include live Access verification.
3. **Hosted concurrency** — real multi-request concurrency against live D1
   (as opposed to local SQLite concurrency tests, which do exist and pass)
   is unverified.
4. **Hosted logs/observability** — the application's structured logging
   (`tests/observability.test.mjs`, `tests/log-leakage-audit.test.mjs`) is
   verified locally; how it surfaces in real Cloudflare Worker logs/tail is
   unverified.
5. **Hosted backup/recovery** — local backup/restore is verified end to end
   (`tests/backup-restore.test.mjs`); real D1 backup/export/import
   mechanics are unverified.
6. **Real browser/network behavior** — demo/production behavior under real
   network latency, real browser quirks, and real DNS/TLS is unverified
   beyond the local dev-server and Playwright-if-available checks this and
   prior sessions could run.

See `docs/product/RISKS.md` for the exact, sourced wording on each of
these, and `docs/DEPLOYMENT.md` for the deployment runbook these gates sit
in front of.

## C. Future product evolution (not defects)

These are deliberate scope boundaries documented in
`docs/product/DECISIONS.md` "Intentionally out of scope," not gaps found
during this gate. Listed here as *possible future direction*, not a
commitment:

- **E1 — Flexible enrolment relationships**: today an enrolment is a single
  student pinned to a single curriculum version for its lifetime, with a
  brand-new enrolment for the next curriculum cycle. A more flexible model
  (e.g. a longer-lived "programme membership" spanning several curricula)
  was never designed or prototyped in this project's history.
- **E2 — Staff assignment**: teacher access is centre-wide by permission,
  not assignment-scoped to specific students (`docs/product/DECISIONS.md`,
  `docs/CASE_STUDY.md` §13). A formal teacher-to-student assignment model
  is a possible future direction, not a bug.
- **Cohort/group delivery**: the product models one student's individual
  journey; there is no group-lesson or cohort-delivery concept.
- **Org/branch flexibility**: the product assumes a single centre context;
  multi-branch/multi-tenant configuration is not modeled (see
  `docs/implementation/VARIABILITY_AND_CONFIGURATION.md` for what does and
  does not vary today).

## D. Foundation package evolution

All four Zeren Foundation packages (Pagination, Data Exchange, Test
Harness, Request Context) are classified **Level 3** — clean reusable
boundary, zero domain coupling enforced by a real automated test, packaged
and installable in isolation — per
`docs/implementation/ZEREN_FOUNDATION.md` (F7/F8/F9). This is this
project's own maturity ceiling on single-application evidence: Level 4
("proven in multiple applications") requires a second real consuming
application this repository can see, and none exists yet. This is accepted
debt, not a testing gap — each package's own isolation/boundary tests
(`packages/*/test/no-domain-import.test.mjs`, and
`packages/zeren-test-harness/test/no-reusable-auth-import.test.mjs`) were
re-run in this P7 gate and are green. No Foundation architecture
investigation was reopened in this session — see
`docs/implementation/ZEREN_FOUNDATION.md` §"Second-application proof plan"
for the existing plan per package.

## E. Low-priority UX polish

- Responsive (375/390/768/1280/1366×768/1440) and accessibility
  (keyboard/focus/ARIA) sign-off in this repository's history rests on
  prior manual/Playwright browser passes documented in
  `docs/QUALITY_EVIDENCE.md`'s ACCESSIBILITY and RESPONSIVENESS sections,
  not on a suite this session re-ran pixel-for-pixel across all six
  viewports; no new UI changed since that sign-off, so no regression is
  expected, but this session did not re-generate fresh browser screenshots
  at each viewport. `tests/e2e/a11y-keyboard.test.mjs` and
  `tests/e2e/resilience.test.mjs` exist as real-browser Playwright checks
  but are not wired into the `npm test` script and require a running dev
  server plus a local Playwright install to execute — noted as debt on the
  CI-wiring, not on product accessibility.
- `docs/RELEASE_RC1.md` is a point-in-time session record (2026-09-10) that
  is not re-synced every session (its `npm test` count, 328/328, reflects
  the suite size at that time, not the then-current 742/742 suite). This P7
  session added
  a note pointing readers to `docs/QUALITY_EVIDENCE.md` for the current
  count rather than rewriting the historical record. A future session could
  consider whether `RELEASE_RC1.md` should be re-dated/consolidated instead
  of continuing to point elsewhere for current numbers.
