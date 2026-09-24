# Tuition360 documentation index

Start here. Each area below has one authoritative source — if two documents
ever seem to disagree, the one listed here as authoritative wins, and the
other should be corrected or removed.

## Product

- **`product/PRODUCT.md`** — product definition, actors, end-to-end journey,
  domain glossary, product principles. Start here to understand *what*
  Tuition360 is.
- **`product/DECISIONS.md`** — the decision register (why it works this
  way) and current scope/non-goals.
- **`product/TRACEABILITY.md`** — capability → business rule →
  implementation → tests mapping, plus product-level acceptance criteria.
- **`product/RISKS.md`** — the authoritative risks/assumptions/open-
  decisions register, including the exact, sourced wording for the
  migration 0011 and Cloudflare-staging status.

## Architecture

- **`ARCHITECTURE.md`** — technical architecture: UI → service → repository
  → storage, auth boundary, T1–T4 implementation notes.
- **`DOMAIN_INVARIANTS.md`** — the invariant list the product principles in
  `product/PRODUCT.md` are grounded in.
- **`AUTH_INTEGRATION.md`** / **`API_PERMISSIONS.md`** — the
  `@zeren/reusable-auth` integration boundary and the full route/permission
  matrix.
- **`PORTFOLIO_MODE.md`** — the demo runtime's guarantees.

## Implementation / onboarding

- **`implementation/VARIABILITY_AND_CONFIGURATION.md`** — what varies by
  centre, the hard-coded-assumption audit, and the configuration boundary
  ("what changes when a second centre adopts Tuition360?").
- **`implementation/ONBOARDING_PLAYBOOK.md`** — the discovery checklist,
  phase-by-phase implementation playbook, and data-onboarding readiness
  notes for a new centre.
- **`implementation/UAT_PACK.md`** — a reusable, workflow-based UAT
  checklist.
- **`DEPLOYMENT.md`** — the separate infrastructure deployment runbook
  (Cloudflare/D1/Access). Kept distinct from product implementation.

## Quality and release

- **`QUALITY_EVIDENCE.md`** — what was tested, what risk it addresses, and
  the current result, across the full hardening history.
- **`M3_MUTATION_TESTING_REPORT.md`** — the detailed mutation-testing pass
  behind the "mutation-strength verification" evidence row.
- **`M1_MIGRATION_0011_FORENSICS.md`** — the authoritative source for the
  migration 0011 investigation and its frozen decision matrix.
- **`RELEASE_RC1.md`** — the RC1 release-preparation record: acceptance
  criteria, checklist, known-debt register, and staging validation status.
- **`ACCEPTED_DEBT_REGISTER.md`** — the current, authoritative accepted-debt
  register (local RC blockers, hosted/staging gates, future product
  evolution, Foundation-package evolution, and low-priority UX polish),
  as of the P7 local release gate.
- **`RELEASE_NOTES_LOCAL_RC.md`** — concise local-RC release notes: what the
  product does, quality evidence, meaningful bugs caught during acceptance,
  and known hosted limitations.
- **`DEPENDENCY_AUDIT.md`** — dependency vulnerability review.

## Portfolio / presentation

- **`CASE_STUDY.md`** — the portfolio-grade case study (problem, users,
  decisions, trade-offs, testing strategy, release status, limitations).
- **`DEMO_WALKTHROUGH.md`** — a guided 5–10 minute demo walkthrough plus
  screenshot-readiness notes.

## Historical / superseded

- **`../AUDIT.md`** — explicitly labeled a pre-retrofit historical snapshot
  (~24% scope coverage at the time). Not current state; kept as real
  engineering history, not as a live source of truth.
- **`../DESIGN.md`** — the original visual/design-system reference. Still
  accurate for the current UI's visual language; not a product-requirements
  document.
