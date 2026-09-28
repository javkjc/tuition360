# Tuition360 — quality evidence summary

What was tested, what risk it addresses, and the current result — organized
by risk area rather than by test count. See each linked document/test file
for detail.

## PRODUCT CORRECTNESS

**At risk**: that the lifecycle rules described in `docs/product/PRODUCT.md`
(final-review-only completion, pinned curriculum versions, deterministic
recommendation) hold under real use, not just in the tests written to match
the code that was actually shipped.

**How it was tested**: a full golden-journey run (`tests/t11-golden-journey.
test.mjs`) exercising screening → recommendation → decision → enrolment →
lessons → review → report → share → next-curriculum in one continuous pass;
16-mutant targeted mutation testing across authorization, immutability,
idempotence, and provenance rules (`docs/M3_MUTATION_TESTING_REPORT.md`);
and, most recently, six parallel operational-acceptance investigation passes
walking every product journey, persona, and supporting capability as a real
user would, rather than re-running existing unit tests.

**Important defects found — told straight, because finding them is the
evidence this process works**:

1. **Enrolment lifecycle could be bypassed through a generic status
   field.** `EnrolmentStatusEditor` let staff set an enrolment's status to
   `in_progress` directly through a generic edit path, skipping
   `startEnrolment`'s lesson/review scaffolding entirely and producing an
   enrolment stuck with no lessons and no review schedule — unrecoverable
   through the UI. This survived the golden-journey test, the mutation-
   testing pass, and every hand-written domain test up to that point,
   because none of them tried mutating status through the generic edit
   surface a real user actually has access to.
2. **Curriculum recommendation was hardcoded to three literal seed IDs.**
   The tier → curriculum mapping resolved specific demo curriculum
   definition IDs rather than resolving by `targetTier` + published status
   against whatever curricula a centre actually created — so a real
   production centre's own curricula could never be recommended. This is
   exactly the seed-dependence failure mode the seed-independence audit
   exists to catch, and it had survived that audit because the audit
   checked that tests didn't *assert* on seed IDs, not that production
   *logic* didn't depend on them.

Both were found during the P4/P5 operational-acceptance session (commit
`c58c215`), root-caused, fixed (`updateEnrolment` now rejects the direct
transition; `resolveTierCurriculumDefinition` resolves by tier + published
status), and each is now pinned by a release-gate regression test
(`tests/p5b-release-gate.test.mjs`) that was verified to fail if the fix is
reverted — not just added and trusted. A following session (P5B) re-verified
both fixes end to end across every user-reachable mutation route and added
adversarial/non-seed fixture coverage (`tests/p5b-adversarial-fixture.
test.mjs`) so a future centre's real (non-seed) curriculum IDs are what the
test suite actually exercises.

A third, lower-severity finding from the same P5B session: a report-share
visibility rule existed only at the route layer. Moving it into the domain
layer and re-running the full suite proved the route-level check was no
longer load-bearing — a real example of authority moving to the correct
layer, confirmed by evidence rather than assumed safe to consolidate
(`tests/p5b-task9-http-bypass.test.mjs`).

**Current result**: Green. 742/742 tests, including the golden journey,
both release-gate regressions, and the adversarial fixture suite. The two
severity-A bugs above are the reason this section exists in the first
place — a development process that never found a bug would be a weaker
claim, not a stronger one.

## SECURITY

**At risk**: unauthorized access to another student's, guardian's, or
centre's data (IDOR-class bugs), and privilege escalation past
role/permission boundaries.

**How it was tested**: cross-student access attempts, permission-boundary
checks, and real HTTP + real JWT + real SQLite authorization mutants
(`docs/M3_MUTATION_TESTING_REPORT.md`, M11/M12), plus a dedicated
access-scope regression suite (`tests/access-scope.test.mjs`).

**Result**: Green. Two authorization mutants (a role check, an IDOR-scoping
SQL condition) were both killed against the real HTTP/JWT/SQLite path, not
just an in-memory unit test. The parent-report boundary (a hashed, expiring,
revocable bearer token, never Access-authenticated) is tested separately
from staff authorization, since it is a deliberately different trust model.

## DATA INTEGRITY

**At risk**: a historical record (a completed screening, a published
curriculum version, a sent report) silently changing after the fact, or an
enrolment/report/share ending up in an invalid state combination.

**How it was tested**: immutability and provenance mutation tests
(`docs/M3_MUTATION_TESTING_REPORT.md`), state-transition integrity auditing
across enrolment/review/report status combinations, fuzz/property testing
against scoring, lifecycle transitions, and expiry rules
(`tests/m2-fuzz-*.test.mjs`), and a dedicated migration-upgrade forensics
pass using real `node:sqlite` reproductions against multiple populated
historical database shapes rather than reading the SQL text.

**Important defects found**: fuzz testing independently closed a
pre-existing gap (M10: a stale-revision review-conflict guard) that the
hand-written suite had missed. Migration 0011 forensics reproduced a real
FK-rebuild-under-enforcement failure at `COMMIT` against a populated
database — root-caused and documented. The product owner subsequently
supplied 2026-09-26 staging evidence that 0011 is applied published
historical migration history with clean checks, so 0011 remains untouched and
is no longer an unresolved reconciliation gate. E1 migration 0016 is locally
verified and remains unapplied remotely pending its final staging gate.

**Result**: Green on everything within local control. Hosted E1 and
production behavior remain unverified; this document does not claim staging
application or production proof.

## PERFORMANCE

**At risk**: list routes (students, enrolments, screenings, reviews,
reports, lessons) that scale acceptably at demo size but fail at real
centre size.

**How it was tested**: load profiling of full-collection list routes at an
800-student synthetic dataset, which identified a full-table-scan pattern
backing a whole-app snapshot/sync protocol (128ms median / 10.5MB payload)
as the largest technical-debt item at the time it was found.

**Result**: Fixed, not just flagged. A subsequent session replaced the
full-snapshot protocol with real server-side cursor pagination across
students, enrolments, reviews, reports, and lessons, including a
fuzz-tested ordering contract and a mutation-confirmed real-SQL
ordering-tiebreak fix (M15) that was found only because the fuzz suite
exercised duplicate sort keys the hand-written tests hadn't. See
`docs/product/DECISIONS.md`, "server-side pagination strategy."

## ACCESSIBILITY

**At risk**: the product being unusable for keyboard-only or
assistive-technology users.

**How it was tested**: keyboard-only navigation and accessible-semantics
checks against the real local dev server using Chromium
(`tests/e2e/a11y-keyboard.test.mjs`), plus manual spot checks this session
across the demo journey's core screens (dashboard, work queue, Student 360)
for focus visibility, heading structure, labeled inputs, and status meaning
that does not depend on color alone.

**Result**: Prior sign-off stands; this session's spot checks found no new
regressions on the screens it touched (the guardian-name and take-home
seed-data changes; no component markup changed). This is not a fresh
full-audit pass — see `docs/product/RISKS.md`'s standing caveat that
browser/device QA beyond spot checks is an assumption, not a guarantee, and
that only Chromium is available in this environment (Firefox/WebKit are
not installed locally).

## RESPONSIVENESS

**At risk**: horizontal overflow, unusable tables/cards, or hidden
call-to-actions on narrow viewports.

**How it was tested**: this session captured the demo journey's core
screens (dashboard, work queue, Student 360) at 375px, 768px, and 1366px
using headless Chromium, checking rendered `scrollWidth` against
`clientWidth` for overflow at each breakpoint.

**Result**: No horizontal overflow detected at any checked breakpoint;
cards stack correctly and primary actions remain visible down to 375px.
This is a targeted spot check of the demo path, not the full documented
6-breakpoint matrix across every screen in the product.

*P7 provenance check (2026-09-25): the accessibility and responsiveness
evidence above was captured in the P6 commit (`b6046e3`), which is a
git-verified descendant of the P4/P5 operational-acceptance commit
(`c58c215`) — the only session in this project's history to edit component
markup (`Student360View.tsx`, `ScreeningView.tsx`, `DashboardView.tsx`,
`WorkQueueView.tsx`, and others). No commit since P6 (P6B, P7) has touched
any component/page file. This evidence therefore postdates the UI as it
currently stands, not just as it stood when written.*

## MIGRATION SAFETY

**At risk**: the historical migration chain (specifically migration 0011)
failing against a real, populated database rather than only a fresh one.

**How it was tested**: real `node:sqlite` reproductions against multiple
populated historical database shapes (`docs/M1_MIGRATION_0011_FORENSICS.md`).

**Result**: Root cause reproduced and documented (an FK-rebuild-under-
enforcement failure at `COMMIT`). The product owner subsequently supplied
current staging evidence on 2026-09-26: 0011 is applied published historical
migration history, with clean foreign-key and quick checks, and must not be
rewritten. The local forensic reproduction remains historical evidence; this
file makes no independent hosted or production claim. E1 migration 0016 is
locally verified and remains unapplied remotely pending its final staging
gate.

## OPERATIONAL ACCEPTANCE

**At risk**: the product working in isolated unit tests while being
confusing, incomplete, or misleading when walked as a real operational
journey — the gap unit tests structurally cannot see because they test
what the code does, not what the code fails to do.

**How it was tested**: six parallel investigation passes over every
product journey, persona, and supporting capability (P4/P5), each followed
by fixes with regression coverage; a further pass (P5B) re-verifying both
severity-A fixes end to end and adding non-seed adversarial fixtures.

**Findings, in full**: 2 severity-A blockers (see PRODUCT CORRECTNESS
above), 5 misleading UI states, and 7 missing handoffs between screens —
all fixed with regression tests in the same session, not deferred.

**Result**: Green. This category exists specifically because "all tests
pass" and "the product works end to end for a real user" are different
claims, and this project's history shows the difference matters — the two
severity-A bugs above had survived every earlier round of testing precisely
because they were operational gaps, not logic gaps the unit tests were ever
positioned to catch.

## PACKAGE / ARCHITECTURAL BOUNDARIES

**At risk**: the `@zeren/*` reusable-foundation packages (data-exchange,
pagination, request-context, test-harness) accidentally importing
Tuition360 domain code, or the reusable-auth integration boundary being
crossed by application code.

**How it was tested**: dedicated boundary tests per package
(`packages/*/test/no-domain-import.test.mjs`,
`packages/zeren-test-harness/test/no-reusable-auth-import.test.mjs`),
pack/isolation rehearsals proving each package still works when extracted
and installed standalone, and a log-leakage re-audit across the integration
seam.

**Result**: Green. All four foundation packages pass their isolation
rehearsal. Per `docs/implementation/ZEREN_FOUNDATION.md` (F7/F8/F9), all
four are classified **Level 3** (clean reusable boundary, package-ready,
zero domain coupling enforced by a real test) — the maturity ceiling this
project's own model allows on single-application evidence. They remain
below Level 4 (proven in multiple applications) because no second real
application has consumed them yet — see `docs/product/RISKS.md` and
`docs/implementation/ZEREN_FOUNDATION.md` for that distinction; this is
accepted debt, not a gap in this project's own testing.

## What this does not establish

Per `docs/M3_MUTATION_TESTING_REPORT.md`: mutation testing here is a
sensitivity signal for the specific rules exercised, not a measure of
overall product quality — most schema, UI, and observability/backup code
was not mutated. Per `docs/product/RISKS.md`: authenticated Cloudflare
staging/production verification and hosted E1 verification remain open —
this evidence summary is not a claim that the product is production-proven.
See `docs/CASE_STUDY.md` §12 and `docs/product/RISKS.md` for the exact
release-status wording.
