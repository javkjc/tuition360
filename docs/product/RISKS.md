# Tuition360 — risks, assumptions, and open decisions

One authoritative register. Each item is classified as exactly one of:
**ASSUMPTION**, **OPEN PRODUCT DECISION**, **TECHNICAL DEBT**, or
**RELEASE BLOCKER**. Where a prior session already established the precise
wording for an item (the migration 0011 status and the Cloudflare staging
status), that wording is quoted directly from its source document rather
than re-derived, per this repository's standing documentation rule.

## RELEASE BLOCKER

### Migration 0011 repair decision — closed historical migration state

The product owner supplied current staging evidence on 2026-09-26: 0011 is
applied, its hosted reconciliation is complete, `PRAGMA foreign_key_check`
is empty, `PRAGMA quick_check` is `ok`, and the pre-E1 enrolments schema is
present. Migration 0011 is published historical migration history and must
not be rewritten. Migration 0016 remains unapplied; its staging application
is gated on the final local pre-publication audit. This does not claim live
Cloudflare Access, authenticated route, or production verification.

The following is the historical M5 decision record, retained for provenance:

Quoted verbatim from `docs/M1_MIGRATION_0011_FORENSICS.md` (status line):

> Status: **forensics and design complete; no authoritative migration file
> changed.** `migrations/0011_student_guardian_field_limits.sql` is untouched
> and remains the live, already-applied-in-this-repo's-own-history migration
> it was before this session. Everything below is evidence and
> non-authoritative proposals, prepared so that whichever action turns out
> to be correct can be taken immediately once M5 (the unseen Cloudflare/D1
> machine's applied-migration state) is confirmed.

And, from the same document's decision matrix:

> **What must NOT be changed until M5 is checked, regardless of case:**
> `migrations/0011_student_guardian_field_limits.sql` itself. This session
> did not modify it, and per the matrix above, at least Cases 3, 4, and 5
> actively require it stay unmodified until specific evidence is gathered —
> only Cases 1 and 2 clear it for editing, and even those still depend on
> confirming the D1 transaction-model question from 1.3 first.

The 2026-09-26 local audit did not touch `migrations/0011...sql` and did not
independently observe M5; the current staging state above is product-owner-
supplied evidence.

### Live Cloudflare Access / production not verified
Quoted from `docs/RELEASE_RC1.md` §1 (RC1 acceptance criteria) and §6:

> **Still NOT part of RC1** — authenticated staging and production-readiness
> checks remain the next gate:
> - [x] Isolated staging Worker deployment
> - [x] Isolated staging D1 migration application
> - [ ] Live Cloudflare Access verification
> - [ ] Authenticated end-to-end route verification against real
>   infrastructure

> **This RC1 has not been verified against live Cloudflare infrastructure.**
> That verification is the explicit next gate (§6), not a completed item.

And `docs/DEPLOYMENT.md`:

> The Worker entry point, staging D1 binding, normalized repository,
> resource APIs, reusable auth integration, audit/logging/security adapters,
> production mode, and safe configuration templates build locally. A
> successful build and the isolated staging migration are not authenticated
> Access proof. Access provisioning, concurrency/network behavior,
> authenticated route verification, hosted golden journey, recovery, and
> production work remain out of scope for this validation.

This session did not deploy anything, did not contact Cloudflare, and did
not use live D1 — consistent with, and in addition to, the above.
**Tuition360 must not be described as production-proven** until the live
Cloudflare Access and authenticated route checks above are resolved. The 0011
reconciliation is complete for staging sequencing; 0016 remains unapplied.

## OPEN PRODUCT DECISIONS

### Teacher row-level access scope
`docs/ARCHITECTURE.md` (T2.6): "Teacher row scope remains an unresolved
product decision: current authorization is permission-level and does not
invent assignment-only access." A `TEACHER` with `students.manage` is not
restricted by the code to their own assigned students today. See
`docs/product/DECISIONS.md` for the full framing. This is a product
decision to be made *with* a real centre during discovery, not a bug to fix
speculatively — see the hard constraint against touching this logic in
`docs/implementation/VARIABILITY_AND_CONFIGURATION.md`.

### D1 transaction-model behavior for `wrangler d1 migrations apply`
`docs/M1_MIGRATION_0011_FORENSICS.md` §1.3: "This session cannot verify
whether Cloudflare D1's real `wrangler d1 migrations apply` applies each
file inside its own pre-opened transaction ... or in autocommit/
statement-batch mode ... Confirming this against real infrastructure is
required evidence before adopting Option A as migrations/0011's replacement
body." This gates part of the migration 0011 decision above and is its own
open question.

## ASSUMPTIONS

### Browser/device QA beyond desktop-width spot checks
`docs/RELEASE_RC1.md` §2 UX: "Responsive viewports — prior sign-off stands;
not re-run this session beyond desktop-width spot checks" and "Keyboard/
focus — prior sign-off stands; not re-verified this session." Current
accessibility/responsive confidence rests on a prior sign-off plus targeted
spot checks, not a fresh full-viewport-matrix pass every session.

### D1 `integrity_check` is unavailable on real D1
`docs/RELEASE_RC1.md` §2 Database and §6: real staging D1 rejected
`PRAGMA integrity_check` with `SQLITE_AUTH`, while the identical check
returns `ok` against local SQLite. FK integrity is independently confirmed
via `pragma_foreign_key_check` (which D1 does authorize) returning zero
rows; the full-database structural integrity check specifically remains
unverifiable against real D1 from this repository's tooling.

### Synthetic performance figures reflect one dataset shape
The 128ms/10.5MB full-scan figures in `docs/RELEASE_RC1.md`'s known-debt
register (superseded by the pagination work, see
`docs/product/DECISIONS.md`) were measured against an 800-student synthetic
dataset. A real centre's actual data shape (record sizes, relationship
density) may perform differently; the pagination redesign removes the
specific full-scan pattern that produced those figures, but no fresh
performance pass against a different synthetic shape was run this session.

## TECHNICAL DEBT

### Full activity-log sorting cost; broad mutation snapshots
Carried forward from `docs/RELEASE_RC1.md`'s known-debt register, both
explicitly marked there as "from Q4/Q5, not re-verified this session" (i.e.
carried from an earlier session's task brief, not independently confirmed
by direct testing at the time RC1 was written). Not independently
re-verified by this session either.

### `react-doctor` warnings
Same sourcing caveat as above — carried forward, not independently
confirmed; `docs/RELEASE_RC1.md` notes "no react-doctor output or report
found in the repo to confirm scope."

### Dev-tooling `npm audit` findings
`docs/DEPENDENCY_AUDIT.md`: 8 findings (1 low / 4 moderate / 3 high) remain,
all in development/build tooling (`drizzle-kit`, `esbuild`,
`@esbuild-kit/*`, and transitive lint/build-tool dependencies). No
production dependency (`@zeren/reusable-auth`, `drizzle-orm`, `jose`, `ky`,
`react`, `react-dom`) is currently reported. `npm audit --omit=dev` reports
0. Tracked separately as low priority.

### Mutation-testing coverage is a sampled signal, not full coverage
`docs/M3_MUTATION_TESTING_REPORT.md`: "Mutation score here is a sensitivity
signal for the ~16 specific rules exercised, not a measure of overall
product quality — most of the schema, UI, and observability/backup code was
not mutated at all." Three specific rules (enrolment-completion
authorization, next-curriculum-requires-completed-enrolment,
review↔enrolment ownership) are flagged in that report as "thin coverage" —
caught by exactly one test each — and named as priorities if the mutation
suite is extended.

### Snapshotted lesson title/overview fields as deferred debt
`docs/ARCHITECTURE.md` (T3): "Snapshotting those two fields remains safe
deferred debt rather than a T3 model change" — completed lesson sessions
store title/planned-activities directly rather than always resolving them
live from the (immutable) template, which is currently safe but noted as a
simplification that was consciously deferred rather than modeled fully.

### Zeren foundation packages await a second real application
`docs/implementation/ZEREN_FOUNDATION.md`: the four `@zeren/*` packages
(data-exchange, pagination, request-context, test-harness) are Level-2
(package-ready, proven reusable in principle via isolation rehearsals) but
not yet Level-3 (proven reusable in practice) — that requires a second real
application to actually consume them, which does not exist yet. This is
foundation work waiting on an external event, not a Tuition360 defect.

### Browser QA in this environment is Chromium-only
`tests/e2e/playwright-env.mjs` and `docs/RELEASE_RC1.md`: Firefox and
WebKit engines are not installed in this sandbox, so the H3 accessibility/
resilience browser suite and this session's responsive spot checks run
against Chromium only. Cross-engine rendering differences are not
exercised locally.

## Notes on sourcing

This register deliberately does not restate every line item from
`docs/RELEASE_RC1.md`'s own known-debt table — that table remains the
authoritative source for release-checklist-level detail. This document
exists to surface the release-blocking and open-decision items in one place
that a reviewer does not have to go hunting through older session reports
to find, quoting rather than paraphrasing wherever the exact prior wording
matters.
