# Tuition360 — quality evidence summary

What was tested, what risk it addresses, and the current result. This
summarizes coverage of risk, not test count — see each linked document/test
file for detail.

| Evidence area | What was tested | Risk addressed | Current result |
|---|---|---|---|
| Golden journey | The full screening → recommendation → decision → enrolment → lessons → review → report → share → next-curriculum path in one continuous run | The end-to-end product story actually holds together, not just its individual pieces | Green (`tests/t11-golden-journey.test.mjs`) |
| Adversarial / security | Cross-student access attempts (IDOR), permission-boundary checks, real HTTP + real JWT + real SQLite authorization mutants | Unauthorized access to another student's/centre's data | Green; two authorization mutants (M11 role check, M12 IDOR scoping SQL) both killed against the real path, not just in-memory (`docs/M3_MUTATION_TESTING_REPORT.md`) |
| Concurrency / idempotence | Optimistic-revision conflict handling; repeated start/complete/decision commands | Duplicate side effects or lost updates under retry/concurrent access | Green; review-completion retry idempotence fixed during RC1 hardening (`docs/RELEASE_RC1.md` known-debt register); lesson start/complete confirmed no-op on repeat (`docs/ARCHITECTURE.md`, T3) |
| Load profiling | Full-collection list-route latency/payload at an 800-student synthetic dataset | Whether list routes scale past a small demo dataset | Identified the full-scan pattern (128ms/10.5MB) as the largest debt item at the time; addressed by the pagination redesign below — see `docs/product/DECISIONS.md` |
| Soak / failure injection | Sustained operation and induced-failure behavior (see `tests/s3-stability.test.mjs`) | Stability under sustained/adverse conditions, not just a single happy-path run | Green |
| Pagination / sync redesign | Deterministic cursor ordering including a duplicate-sort-key tiebreak, across students/enrolments/reviews/reports/lessons | Full-table-scan performance risk, and non-deterministic pagination under ties | Green; a real ordering-tiebreak gap was found and closed under mutation testing (M15) after surviving every pre-existing pagination test |
| Migration upgrade testing | Real `node:sqlite` reproductions of migration 0011 against multiple populated historical database shapes (not just reading the SQL text) | Whether the historical migration chain safely upgrades a real, populated database, not just a fresh one | Root cause reproduced and documented (FK-rebuild-under-enforcement failure at `COMMIT`); a corrected proposal is designed, fixture-tested, and proven — but deliberately **not applied** to the authoritative migration pending M5's state (`docs/M1_MIGRATION_0011_FORENSICS.md`) |
| Backup / restore | A rehearsed backup/restore path over D1-shaped data | Data-loss risk during migration or recovery | Green locally (`tests/backup-restore.test.mjs`); not yet rehearsed against real production D1 |
| Fuzz / property testing | Randomized inputs against scoring, pagination, lifecycle transitions, expiry, and relationship rules (`tests/m2-fuzz-*.test.mjs`) | Edge cases outside the specific examples hand-written fixtures happen to cover | Green; independently closed a pre-existing gap (M10, stale-revision review-conflict guard) that the hand-written suite had missed |
| Mutation-strength verification | 16 mutants applied one at a time across authorization, immutability, idempotence, provenance, and pagination-ordering rules; 2 run against the real HTTP+JWT+SQLite path | Whether the test suite would actually catch a real regression in these rules, not just pass by coincidence | 13 killed, 1 equivalent mutant (verified by reading the guard logic, not assumed), 2 genuine gaps found and closed with new regression tests; 3 rules flagged as "thin coverage" (caught by exactly one test) for future priority (`docs/M3_MUTATION_TESTING_REPORT.md`) |
| Accessibility / resilience | Responsive/keyboard-focus checks; prior sign-off plus session-specific spot checks | Usability for keyboard/assistive-technology users and across viewport sizes | Prior sign-off stands; not re-run as a full viewport matrix every session — see `docs/product/RISKS.md` for the exact caveat |
| Clean-clone / build reproducibility | `npm install` + full build from a genuinely clean checkout | Whether the repository actually builds for someone who is not the original developer's machine | Verified (`docs/RELEASE_RC1.md` §2, "Clean-clone install + build green") |

## What this does not establish

Per `docs/M3_MUTATION_TESTING_REPORT.md`: mutation testing here is a
sensitivity signal for the specific rules exercised, not a measure of
overall product quality — most schema, UI, and observability/backup code
was not mutated. Per `docs/product/RISKS.md`: authenticated Cloudflare
staging/production verification, and the migration 0011 decision, remain
open — this evidence summary is not a claim that the product is
production-proven. See `docs/CASE_STUDY.md` §12 and `docs/product/
RISKS.md` for the exact release-status wording.
