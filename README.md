# Tuition360

Tuition360 is a tuition / special-education centre operations system. It
covers one student's journey end to end — screening, curriculum
recommendation, a parent's decision, enrolment against a specific
curriculum version, lesson-by-lesson delivery, review, an immutable
report, and a shareable link to it — for three actors: a centre
administrator, teaching staff, and a parent/guardian through a read-only
report link. It is teacher-facing operational software, not a CRM,
billing, or scheduling tool — see `docs/product/DECISIONS.md` for the exact
scope boundary.

It preserves the existing screening, curriculum, lesson, review, report,
and parent-report workflows while providing two runtime modes.

Production mode is a Cloudflare Worker application with a D1 persistence seam,
safe deployment templates, and an explicit integration boundary for the
reusable authentication, RBAC, audit, logging, request-ID, and security
module. It is deployment-ready in configuration but has no live infrastructure
from this repository run.

Portfolio mode is a backend-free, deterministic synthetic demo. It needs no D1,
Cloudflare Access, secrets, or external API and is suitable for zero-cost
static/public hosting.

## Quick start

Prerequisite: Node.js version 22.13.0 or newer.

    npm install
    npm run dev

npm run dev and npm run dev:demo explicitly start Portfolio Demo mode. The UI
displays Portfolio Demo — synthetic data. Use npm run build:demo for a
static/demo build.

npm run build selects production mode and verifies the Worker-oriented build.
It does not deploy or create Cloudflare resources.

## Architecture

The shared UI and domain service sit above a repository and storage interface:

    UI routes/components
      -> EduTrackService domain/application layer
        -> EduTrackRepository
          -> StorageAdapter
             -> Portfolio: deterministic local snapshot
             -> Production: permission-scoped Worker resource/command APIs -> normalized D1

No screen selects a database technology. The service owns domain mutations and
invariants; repositories own lookup and persistence boundaries. Production
T1 writes use permission-scoped domain command APIs, optimistic per-resource
revisions, and normalized D1 repositories. Other existing resource APIs remain
available during the incremental migration.
The JSON payload retained in each normalized row preserves the validated
aggregate shape while explicit relationship columns, indexes, token hashes,
and screening-result rows provide queryable persistence boundaries.

## Existing product surface

- Dashboard and operational activity
- Students and Student 360
- Student profile, guardian relationship, and enrolment history management
- Screenings and weighted scoring
- Pinned screening rubric versions, deterministic tiering, curriculum
  recommendation, and staff-recorded parent decisions
- Curriculum definitions, versions, lessons, and lesson completion
- Enrolments pinned to exact curriculum versions
- Reviews and report generation
- Immutable report versions, corrections, and parent report access
- Communication/content library and administration views
- Responsive navigation, breadcrumbs, and contextual back actions

The current route surface includes /dashboard, /students,
/students/[studentId], nested enrolment/lesson/review/screening routes,
/screenings, /curriculum, /lessons, /reviews, /reports, /content,
/administration, access-denied, and /parent/report/[token].

The T2 journey is `Student -> Screening -> pinned rubric result -> curriculum
recommendation -> staff-recorded parent decision -> T1 enrolment handoff`.
Completed screenings and their recommendations are historical snapshots; a
later curriculum or rubric version does not recalculate them.

## Authentication and administration

Tuition360 consumes the private packaged auth dependency `@zeren/reusable-auth`
from the repository-controlled `packages/zeren-reusable-auth.tgz` artifact.
The reusable module owns identity verification, ACTIVE-user enforcement, RBAC, system
roles, SUPER_ADMIN semantics, Users/Roles/Audit administration, provisioning,
audit persistence, runtime logging, request IDs, same-origin checks, and
security headers. This retrofit does not copy or reimplement it. Tuition360
provides only:

- worker/integration/access-control/application-manifest.ts with the
  application permissions and default roles
- worker/integration/access-control/route-guard.ts as the narrow adapter
  contract for the reusable module
- permission-scoped resource handlers behind that adapter
- a retired `/api/state` endpoint returning HTTP 410; it is not a second
  persistence model

Production generic resource PUT is also retired with HTTP 410. T1/T2 writes
use typed command routes, targeted D1 upserts, optimistic revisions, and
atomic application-audit statements. Screening completion creates a
recommendation row, so it requires both screening and enrolment management
permissions. Recommendation enrolments retain exact `sourceScreeningId` and
`curriculumVersionId` values.

T2.6 adds the constrained Lesson template/session foundation and typed Lesson
start/completion persistence. Existing Lesson sessions are preserved on retry;
new sessions are created only when absent. `student_guardians` is the active
guardian relationship source of truth, and the screening session payload is the
authoritative mutable result representation while normalized result rows remain
a synchronized SQL projection. Demo and production parent decisions use the
exact share-bound guardian and emit an atomic application audit event in
production.

T3 adds the Lesson Delivery flow on that foundation: staff can open the pinned
enrolment lessons, save typed progress, complete the current lesson, and
continue to the next session. Lesson templates are immutable version-bound
reference content; delivery sessions preserve their enrolment, student,
template, planned-activity snapshot, final record, and audit history. Production
uses targeted D1 Lesson commands with `lessons.read`/`lessons.manage`; the demo
uses the same lifecycle rules. Take-home notes are a separate, optional record
attached to a lesson session — staff can add one after delivery when useful
for a student, independent of the lesson-completion flow. A completion
report surfaces only a take-home note count; note content itself is never
included in the parent-facing report.

See docs/AUTH_INTEGRATION.md and docs/API_PERMISSIONS.md for the integration
boundary and route matrix. The application manifest does not change
SUPER_ADMIN semantics.

## Commands

- npm run dev or npm run dev:demo: local synthetic demo
- npm run build: production-mode build check
- npm run build:demo: portfolio/demo build check
- npm test: demo build, domain tests, mode/config tests, and rendered tests
- npm run typecheck: strict TypeScript check
- npm run lint: ESLint
- npm run db:generate: generate Drizzle migrations
- npm run db:create: later create the named D1 database
- npm run db:migrate: later apply D1 migrations remotely after authorization
- npm run db:migrate:local: rehearse D1 migrations locally
- npm run bootstrap-admin -- --email admin@example.com --name "Centre Admin" --database tuition360-production: delegates to the reusable workflow
- npm run deploy: later production deployment command; not run here

## Documentation

Start at `docs/README.md` for the full index. Most useful entry points:

- **What it is / why it works this way**: `docs/product/PRODUCT.md`,
  `docs/product/DECISIONS.md`
- **Is this a real product I can trust?**: `docs/CASE_STUDY.md`,
  `docs/QUALITY_EVIDENCE.md`
- **Onboarding a new centre**: `docs/implementation/
  VARIABILITY_AND_CONFIGURATION.md`, `docs/implementation/
  ONBOARDING_PLAYBOOK.md`
- **Architecture and integration**: `docs/ARCHITECTURE.md`,
  `docs/DOMAIN_INVARIANTS.md`, `docs/AUTH_INTEGRATION.md`,
  `docs/API_PERMISSIONS.md`, `docs/PORTFOLIO_MODE.md`, `docs/DEPLOYMENT.md`
- **Current release status** (read before assuming production-readiness):
  `docs/product/RISKS.md`

No deployment, database, Access application, or other Cloudflare resource was
created by this retrofit.

The auth artifact is refreshed by the reusable-auth repository with `npm pack`
and replaced in `packages/` when a versioned upgrade is approved. Tuition360
does not require a sibling `zeren-products` checkout. Demo mode remains
portable and backend-free; production builds consume the same package through
the checked-in artifact.
