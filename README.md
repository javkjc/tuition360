# Tuition360

Tuition360 is an operational learning-lifecycle system for tuition and
specialist-education centres. It follows one student through the whole
programme — screening, curriculum recommendation, a parent's decision,
enrolment against a specific curriculum version, lesson-by-lesson delivery,
review, an immutable report, and a shareable read-only link to it — as one
durable, queryable record instead of a spreadsheet, a folder of documents,
and a teacher's memory.

It is not a generic school ERP, an attendance system, a scheduling system,
a billing system, a CRM, an LMS assignment/submission platform, a parent
portal, or an AI product. See `docs/product/DECISIONS.md` for the exact,
verified scope boundary.

## The problem

A centre running a structured, multi-stage programme needs to answer, for
any student: where are they in their programme, what was recommended and
why, what has actually been delivered, and what did we tell the parents —
consistently, and without reconstructing it after the fact. Two things make
that harder than ordinary CRUD: the record has to stay *historically true*
even as curricula and rubrics change over time, and a report already sent
to a parent has to remain exactly what was sent, even after a correction.

## Who uses it

- **Centre administrator** — full operational and curriculum-authoring
  access, plus reassigning a student to a different teacher.
- **Teacher / centre staff** — the day-to-day journey: screening, lessons,
  reviews, reports, sharing.
- **Parent / guardian** — a single, token-scoped, read-only view of one
  report, with the ability to record one decision against it. No account,
  no login.

Full actor detail: `docs/product/PRODUCT.md`.

## The lifecycle

    Student -> Guardian -> Screening -> Recommendation -> Parent Decision
      -> Enrolment -> Lesson Delivery -> Mid-Stage Review -> Continue Lessons
      -> Final Review -> Report -> Share Report -> Next Curriculum
      -> New Enrolment -> Lesson Delivery again

Every step is a real, queryable record. Completing a screening freezes its
score, tier, and recommendation; an enrolment pins one exact curriculum
version for its entire life; only a completed final review — never the
final lesson itself — completes an enrolment; and a report is an immutable
snapshot, where a correction creates a new version rather than editing the
old one. Full terminology and lifecycle notes: `docs/product/PRODUCT.md` §3–4.

## Notable product decisions

The full register, each traced to a real commit, test, or finding, is in
`docs/product/DECISIONS.md`. Worth calling out here:

- **Curriculum version pinning** — an enrolment never follows a "current
  curriculum" pointer that can drift; it is pinned to the exact version it
  started against.
- **Final review, not the final lesson, completes an enrolment** — lesson
  delivery is a mechanical record of what was taught; review is the
  judgment call on readiness, kept as a separate authority.
- **Next curriculum creates a new enrolment**, never edits the completed
  one — so every past curriculum's history stays intact and independently
  auditable.
- **Immutable, versioned reports** — a correction is a new version, never
  an edit to a published one.
- **Read-only parent report links, not parent accounts** — a parent needs
  to see one report and record one decision, not manage an ongoing
  relationship with the system.
- **Take-home guidance, not assignment/submission tracking** — a free-text
  note attached after delivery, deliberately simplified from an earlier
  "assignment" framing once that scope proved unnecessary.
- **Progress is derived, never duplicated** — progress reads are read-only
  projections aggregated from the underlying records, so they can never
  disagree with what actually happened.

## See it work

    npm install
    npm run dev

This starts Portfolio Demo mode: a backend-free, deterministic synthetic
demo (six representative students at different lifecycle stages — see
`app/data/seed.ts`) that needs no database, secrets, or external API. The
UI displays a **Portfolio Demo — synthetic data** banner and a
**Reset demo data** control at all times in this mode.

For a guided tour rather than free exploration, follow
`docs/DEMO_WALKTHROUGH.md` — a single authoritative 5–10 minute journey
(plus a 60–90 second version) through the demo's six personas, naming
exactly what to click and which product decision each stop demonstrates.

## Architecture, at a glance

    UI routes/components
      -> EduTrackService domain/application layer
        -> EduTrackRepository
          -> StorageAdapter
             -> Portfolio: deterministic local snapshot
             -> Production: permission-scoped Worker resource/command APIs -> normalized D1

No screen selects a database technology — the same domain service and UI
drive both runtime modes. Production mode is a Cloudflare Worker
application with a D1 persistence seam and an explicit integration
boundary for a vendored reusable authentication/RBAC/audit module
(`@zeren/reusable-auth`); it is deployment-ready in configuration but has
no live infrastructure from this repository. Full detail, including the
route-by-route permission matrix and the incremental-migration history
behind specific API surfaces: `docs/ARCHITECTURE.md`,
`docs/AUTH_INTEGRATION.md`, `docs/API_PERMISSIONS.md`.

## Quality and evidence

`docs/QUALITY_EVIDENCE.md` organizes what was tested by risk — product
correctness, security, data integrity, performance, accessibility,
responsiveness, migration safety, operational acceptance, and package
boundaries — including an honest account of two severity-A defects found
and fixed during operational acceptance testing, each now pinned by a
regression test. `docs/product/RISKS.md` is the current, classified list of
what remains open (a migration decision pending real D1 behavior, and
authenticated Cloudflare staging verification) — read it before assuming
production-readiness.

## Local run instructions

Prerequisite: Node.js version 22.13.0 or newer.

    npm install
    npm run dev            # Portfolio Demo mode (default)
    npm run dev:demo       # same, explicit
    npm run build:demo     # static/demo build check
    npm run build          # production-mode build check (no deploy)
    npm test               # full test suite
    npm run typecheck      # strict TypeScript check
    npm run lint           # ESLint

No deployment, database, Access application, or other Cloudflare resource
is created by any of the above.

## Documentation

Start at `docs/README.md` for the full index. Most useful entry points:

- **What it is / why it works this way**: `docs/product/PRODUCT.md`,
  `docs/product/DECISIONS.md`
- **Is this a real product I can trust?**: `docs/CASE_STUDY.md`,
  `docs/QUALITY_EVIDENCE.md`
- **See it in action**: `docs/DEMO_WALKTHROUGH.md`
- **Onboarding a new centre**: `docs/implementation/
  VARIABILITY_AND_CONFIGURATION.md`, `docs/implementation/
  ONBOARDING_PLAYBOOK.md`
- **Architecture and integration**: `docs/ARCHITECTURE.md`,
  `docs/DOMAIN_INVARIANTS.md`, `docs/AUTH_INTEGRATION.md`,
  `docs/API_PERMISSIONS.md`, `docs/PORTFOLIO_MODE.md`, `docs/DEPLOYMENT.md`
- **Current release status** (read before assuming production-readiness):
  `docs/product/RISKS.md`
