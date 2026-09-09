# Tuition360 — RC1 release preparation

Prepared locally. **Nothing in this document has been deployed.** No
Cloudflare resource, live D1 database, or live Access application was
created or touched while preparing it.

Base commit at time of writing: `57a5a3e` (origin/main), plus an uncommitted
working-tree diff from this session's R1 (demo/portfolio polish) and R2
(clean-clone hygiene) work — see `git diff` / `git status` for the exact set,
left for review rather than committed automatically.

---

## 1. RC1 acceptance criteria

RC1 is met when, on a clean checkout of the target commit:

- [ ] No open CRITICAL/HIGH domain finding (Q1–Q3 passes closed per their own
      commits; no new one found this session)
- [ ] No open P0/P1 workflow defect
- [ ] `npm test` green (328/328 as of this session)
- [ ] Golden journey (`tests/t11-golden-journey.test.mjs`) green
- [ ] Clean-clone install + build green (verified this session, see R2 report)
- [ ] `npm run build:demo` green
- [ ] `npm run build` (production mode) green
- [ ] Full migration chain (0001→0014 app + 9001→9008 vendored auth) applies
      in order with a clean `PRAGMA foreign_key_check`
- [ ] Security baseline: Q3 findings closed (per commit `5f26a21`); no new
      finding surfaced this session
- [ ] Performance baseline: Q4 findings closed (per commit `57a5a3e`); this
      session did not re-run a full performance pass — see §4 caveat
- [ ] Browser/responsive acceptance: prior sign-off stands; this session's
      own browser checks (Chromium/Playwright, demo mode, 9 nav routes, full
      mutate→refresh→reset cycle) found no new regression

**Explicitly NOT part of RC1** — these are the next gate, not a completed
item, and nothing below has been attempted this session:

- [ ] Live Cloudflare Worker deployment
- [ ] Live D1 migration application
- [ ] Live Cloudflare Access verification
- [ ] Authenticated end-to-end route verification against real infrastructure

## 2. Release checklist

### Code
- [ ] Working tree reviewed and intentionally committed (this session leaves
      it **uncommitted** for your review — see `git status`)
- [ ] Exact commit tagged/recorded before staging deploy
- [ ] `npm test` — 328/328 passing
- [ ] `npx tsc --noEmit` — clean
- [ ] `npm run lint` — 0 errors (2 pre-existing warnings in a generated
      `worker-configuration.d.ts`, not source)
- [ ] `npm audit --omit=dev` — 0 vulnerabilities (dev-only findings tracked
      in `docs/DEPENDENCY_AUDIT.md`)

### Database
- [ ] Migration order verified 0001→0014, then vendored auth 9001→9008
      (`npm run db:sync-auth-migrations` regenerates the 900x files; they are
      gitignored by design)
- [ ] `PRAGMA foreign_key_check` clean after full chain application
- [ ] Rollback expectation: Wrangler/D1 migration rollback semantics per
      `docs/DEPLOYMENT.md`; no `BEGIN`/`COMMIT` embedded in migration SQL
- [ ] Migration rehearsal plan: see §5 below — local SQLite only, never run
      against live D1 in this session

### Auth
- [ ] Permissions manifest: `worker/integration/access-control/application-manifest.ts`
- [ ] Staff roles: CENTRE_ADMIN, TEACHER (application-defined); SUPER_ADMIN
      owned by `@zeren/reusable-auth`, unmodified this session
- [ ] Parent share boundary: `/api/parent/report/[token]` stays outside
      Access; resolves a hashed, active, token-bound record only
- [ ] `@zeren/reusable-auth` package version: vendored at
      `packages/zeren-reusable-auth.tgz`; not modified or republished this
      session

### Functional
- [ ] Golden journey (`t11-golden-journey.test.mjs`) — green
- [ ] Curriculum authoring (draft/amend/publish/archive) — green in suite;
      version-history UI spot-checked in browser this session
- [ ] Report sharing (create/resend/revoke/expiry) — green in suite; revoked
      and time-expired share states now demonstrated in demo data
- [ ] Next curriculum — green in suite (`t7-next-curriculum.test.mjs`)
- [ ] Take-home notes — green in suite (`t4-*` take-home tests); README
      corrected this session (previously said "intentionally not included",
      which was stale)

### UX
- [ ] Responsive viewports — prior sign-off stands; not re-run this session
      beyond desktop-width spot checks
- [ ] Keyboard/focus — prior sign-off stands; not re-verified this session
- [ ] Demo reset — verified this session end-to-end in a real browser
      (mutate → refresh → persists → reset → canonical seed returns)

### Deployment
- [ ] **Still NOT performed.** No Worker deploy, no D1 create/migrate
      against live infrastructure, no Access application, no DNS change.
- [ ] Future staging steps: see §6 Staging validation plan.

## 3. Release notes (RC1)

Tuition360 is a teacher-facing student-journey workspace covering:

- Student/guardian management, with row-level access scoped by assigned
  teacher and centre-admin full visibility
- Screening: weighted multi-criterion scoring, deterministic tier mapping,
  pinned rubric/assessment versions, staff-recorded parent decisions
- Curriculum authoring and versioning: draft → publish → archive lifecycle,
  version history, lesson-template sequences pinned per version
- Enrolment pinned to an exact curriculum version; parent decision →
  enrolment handoff
- Lesson delivery: planned-activity snapshots, delivery recording, take-home
  notes as a separate optional per-lesson record (never included in the
  parent-facing report; a completion report surfaces only a count)
- Progress tracking, mid-stage review, and final review, gated by lesson
  count against the pinned curriculum version
- Immutable report versions (screening evaluation, mid-curriculum progress,
  curriculum completion), with correction via a new version rather than
  mutation
- Guardian report sharing: hashed bearer tokens, mandatory 30-day expiry,
  resend (revoke-and-replace), explicit revoke, rate-limited public
  token-consumption endpoint
- Next-curriculum recommendation and re-enrolment loop
- Role/permission/audit foundations via the vendored `@zeren/reusable-auth`
  module (identity, RBAC, SUPER_ADMIN semantics, audit persistence, request
  IDs, security headers) — Tuition360 supplies only its own permission
  manifest and route guard, and does not fork or reimplement the module
- Two runtime modes: a backend-free deterministic Portfolio demo (browser-
  local persistence, versioned storage key, explicit reset) and a
  Cloudflare Worker + D1 production mode, prepared but not yet deployed

Known minor debt is tracked in §4 below and is not release-blocking.

**This RC1 has not been verified against live Cloudflare infrastructure.**
That verification is the explicit next gate (§6), not a completed item.

## 4. Known debt register

Caveat on sourcing: Q4 (performance) and Q5 (code-health) passes were
completed in an earlier session this document's author (this session) did
not have visibility into beyond Q4's closing commit diff (`57a5a3e`) and no
Q5 commit or report exists anywhere in git history for this repository. Items
below marked **(from Q4/Q5, not re-verified this session)** are carried
forward from the task brief as given, not independently confirmed. Items
marked **(found this session)** were actually observed via direct code
reading, test runs, or browser checks during R1/R2 of this session. Note
also that `AUDIT.md` at the repo root is an explicitly-labeled **historical
snapshot** from early in the project (routing/persistence/multi-curriculum
described as "not built," ~22% scope coverage) — it does not reflect current
state and should not be read as a current debt source.

| Item | Classification | Source |
|---|---|---|
| Unbounded list resources at current centre scale — confirmed and quantified this session: `/api/lessons` and sibling full-collection list routes (students/enrolments/screenings/reviews/reports) are genuine full-table scans backing the client's whole-app snapshot/sync protocol (`app/data/remote-storage.ts`); 128ms median / 10.5MB payload at an 800-student synthetic dataset, confirmed `SCAN` via `EXPLAIN QUERY PLAN`. **This is now the single largest piece of technical debt in the project.** Fixing it means redesigning the client's full-snapshot sync into a paginated protocol — a cross-cutting architectural change, correctly out of scope for a surgical S1–S3 hardening pass. Two narrower, related unbounded-read defects (Student360/enrolment/screening single-record lookups; the dashboard activity feed) were found and fixed this session — see the S1–S3 session report. | POST-V1 (largest item) | confirmed and quantified this session (S2 performance pass) |
| Full activity-log sorting cost | POST-V1 | from Q4/Q5, not re-verified this session |
| Broad mutation snapshots (whole-aggregate rewrite on write) | POST-V1 | from Q4/Q5, not re-verified this session |
| react-doctor warnings | LOW PRIORITY | from Q4/Q5, not re-verified this session — no react-doctor output or report found in the repo to confirm scope |
| `.codegraph` symlink and `.omo/` (740 files) tracked in git, pointing at/derived from the original developer's local machine | BEFORE PRODUCTION | found this session (R2) — untracked and gitignored in the working tree, left uncommitted for review |
| README described take-home notes as "intentionally not included" | LOW PRIORITY (docs only) | found this session (R1/R2) — corrected in the working tree |
| Curriculum index embedded preview broke out of its grid column, causing large desktop whitespace | done — fixed this session | found and fixed this session (R1) |
| Student stage badge showed "Lesson 1" for an enrolment with all lessons complete and review pending | done — fixed this session | found and fixed this session (R1) |
| Demo report-share dates were hardcoded to fixed 2026 calendar dates, so all shares would eventually read as expired regardless of when the demo is viewed | done — fixed this session | found and fixed this session (R1) |
| Demo persistence-key schema-version bump was implicit (string literal, no documented bump procedure) | done — fixed this session | found and fixed this session (R1) |
| `npm install` (not `ci`) reports 15 dev-tooling vulnerabilities (1 low/6 moderate/8 high); `npm audit --omit=dev` reports 0 | LOW PRIORITY, tracked separately | `docs/DEPENDENCY_AUDIT.md`, confirmed current this session |
| Stray unreferenced `screenings-clean.png` at repo root | done — removed this session | found this session (R2) — confirmed genuinely orphaned (no reference in any doc/markdown/source) and removed |
| Live Cloudflare staging validation not yet performed | BLOCKER (for production, not for RC1 itself) | by design — see §6 |
| `curriculum-api.ts` didn't check HTTP method on 5 routes (amend/publish/archive/add-lesson/reorder) — a `DELETE` could archive a published curriculum version; every other worker route file gates on method, this one only did so where two handlers shared a route shape and needed disambiguating | done — fixed this session (MEDIUM, S1 security pass) | found and fixed this session — see the S1–S3 session report |
| Review-completion retry returned 409 on a stale-revision replay of an already-completed review, instead of the idempotent 200 that lesson completion returns on the same kind of retry — caused by an early route-level revision check (and a matching service-level check ordered before the "already completed" branch) that lesson completion doesn't have | done — fixed this session (S3 stability pass) | found and fixed this session — see the S1–S3 session report |

No BLOCKER-classified item was found against RC1 itself (i.e., nothing here
blocks calling the local baseline done); live staging validation is a
BLOCKER for production release, tracked as the explicit next gate.

## 5. Database / migration runbook (local/staging, no live D1)

1. **Identify current migration level.** `ls migrations/*.sql | sort` for
   the app migrations (0001–0014, checked in); run
   `npm run db:sync-auth-migrations` to materialize the vendored auth
   migrations as `9001`–`9008` (gitignored, regenerated from
   `node_modules/@zeren/reusable-auth/migrations` on demand — do not hand-edit
   or commit them).
2. **Apply pending migrations (local rehearsal).**
   `npm run db:migrate:local` runs the sync step then
   `wrangler d1 migrations apply tuition360-production --local`, which uses
   Wrangler's local D1 emulation — no live Cloudflare account access. For a
   lighter-weight rehearsal without Wrangler, apply the `.sql` files in
   filename order to a fresh `node:sqlite` `DatabaseSync` (exactly what this
   session did for verification — see R2 report).
3. **Verify FK integrity.** `PRAGMA foreign_key_check;` after the full chain
   — must return zero rows.
4. **Verify key tables/indexes/triggers.** Query
   `sqlite_master` for `type IN ('table','index','trigger')` and diff against
   the expected set (this session found 31 tables / 53 indexes / 19 triggers
   for the current chain — record this baseline and diff future runs
   against it).
5. **Backup before migrating** an environment with real data: D1 has no
   automatic point-in-time restore usable from this workflow, so export/backup
   before any migration in a staging or production D1 is required and is the
   deployer's responsibility at that time — not exercised in this session.
6. **Stop-if-fails rule.** Per `docs/DEPLOYMENT.md`: never mark a migration
   applied after an error or after any non-empty `PRAGMA foreign_key_check`.
   If a migration partially applies, do not manually patch state — repair the
   underlying data locally, rehearse again, and let the migration runner's
   own rollback semantics handle the failed attempt.

## 6. Staging validation plan (future — not executed)

Listed for the next gate. No Cloudflare call was made to produce this list.

- [ ] Worker deployment to a staging environment
- [ ] D1 binding wired and confirmed reachable
- [ ] Migration chain applied against staging D1, FK check clean
- [ ] Cloudflare Access identity verified end-to-end (real JWT, real team
      domain/audience)
- [ ] Permission matrix exercised per role (CENTRE_ADMIN, TEACHER) against
      real Access identities
- [ ] Golden journey run against staging over HTTP
- [ ] Concurrent-write behavior checked (optimistic revision conflicts)
- [ ] Report share create/resend/revoke against staging, including the
      public token-consumption endpoint
- [ ] Share expiry and revocation enforced against staging (real elapsed
      time, not the local relative-date seed trick used in demo mode)
- [ ] Next-curriculum loop run against staging
- [ ] Browser/device QA against the deployed staging URL
- [ ] Logs/audit trail inspected for the above runs
- [ ] Backup/recovery rehearsed against staging D1 (not production)

## 7. Version / release identifier

No product version identifier existed before this session beyond
`package.json`'s default `0.1.0`. Established `0.9.0-rc.1` for this
release-candidate baseline, aligned with semver release-candidate
convention. No release automation was added; no package was published.

## 8. Final local release rehearsal

See §D of the final report (delivered in-conversation) for the exact command
output. Summary: `npm test`, `npm run build`, `npm run build:demo`,
`npx tsc --noEmit`, `npm run lint`, `git diff --check`, and
`npm audit --omit=dev` all pass on the current working tree; the full
migration chain (§5) applies cleanly; golden journey, curriculum authoring,
report sharing, review, and next-curriculum real-path tests are all part of
the green `npm test` run; demo refresh/reset was rehearsed in a real browser
this session (§ R1 report). Responsive smoke was spot-checked at desktop
width only this session — full-viewport-matrix responsive acceptance is
carried forward from the prior sign-off, not re-run in full here.
