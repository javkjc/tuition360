# Tuition360

Tuition360 is the canonical product repository for a teacher-facing student
journey workspace. It preserves the existing screening, curriculum, lesson,
review, report, and parent-report workflows while providing two runtime modes.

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
             -> Production: Worker /api/state -> D1 snapshot table

No screen selects a database technology. The service owns domain mutations and
invariants; repositories own lookup and persistence boundaries. Production
writes use optimistic snapshot revisions. The current D1 migration stores the
existing relational domain aggregate as a validated JSON envelope so the
working domain model can be deployed without prematurely rewriting it into
unvalidated CRUD tables. A normalized D1 migration remains a documented review
item.

## Existing product surface

- Dashboard and operational activity
- Students and Student 360
- Screenings and weighted scoring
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

## Authentication and administration

The checkout did not contain an active authentication/RBAC implementation.
Historical auth/admin scaffolding was retired by the domain refactor, and the
reusable module is not currently published as a package dependency. This
retrofit does not copy it. Instead, Tuition360 provides:

- worker/integration/access-control/application-manifest.ts with the
  application permissions and default roles
- worker/integration/access-control/route-guard.ts as the narrow adapter
  contract for the reusable module
- a fail-closed production state endpoint until that adapter is wired

See docs/DEPLOYMENT.md for the exact integration sequence. The application
manifest does not change SUPER_ADMIN semantics.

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
- npm run bootstrap-admin: intentionally blocked until auth packaging
- npm run deploy: later production deployment command; not run here

## Documentation

- docs/ARCHITECTURE.md
- docs/DOMAIN_INVARIANTS.md
- docs/PORTFOLIO_MODE.md
- docs/DEPLOYMENT.md

No deployment, database, Access application, or other Cloudflare resource was
created by this retrofit.
