# Tuition360 architecture

This repository is the canonical Tuition360 product source. It is an existing
Vinext/React application with a Cloudflare Worker entry point, a typed domain
model, and a service/repository seam. The retrofit keeps those product paths
and adds explicit production and portfolio runtime boundaries.

## Current inventory and disposition

| Area | Current state | Disposition |
| --- | --- | --- |
| React/Vinext routes and shared shell | Existing responsive workspace and parent-report routes | KEEP |
| Domain types and service | Existing versioned student journey logic | KEEP |
| Repository and selectors | Existing safe lookup boundary | KEEP, EXTEND |
| Local snapshot storage | Existing browser/device persistence | KEEP for demo |
| Worker image handling | Existing asset/image Worker path | KEEP |
| Worker resource APIs | Permission-scoped collection transport | KEEP, refine to command DTOs in T1 |
| Worker `/api/state` | Transitional aggregate endpoint | RETIRE after caller verification |
| D1 schema | Existing snapshot plus normalized additive migration | KEEP normalized path; snapshot remains transition knowledge |
| Auth/RBAC/admin/audit | Sibling reusable module | INTEGRATE through package exports, do not duplicate |
| Demo seed | Existing deterministic relational seed | KEEP, sanitize and label |
| Wrangler route/account values | Included a live-looking legacy hostname | REMOVE and parameterize |

## Shared runtime flow

    UI route/component
      -> useEduTrackDatabase / useEduTrackService
        -> EduTrackService
          -> EduTrackRepository
            -> StorageAdapter

    demo         -> MemoryStorageAdapter + LocalSnapshotStorageAdapter + seed
    production   -> RemoteStorageAdapter -> Worker resource/command APIs -> D1
                                       -> reusable auth/RBAC/audit/security

The UI does not import D1 bindings, Worker secrets, or Cloudflare Access. The
production adapter uses the same repository and service contracts as demo. The
demo adapter uses the same seed and service, and reset replaces the complete
snapshot rather than implementing a second set of business rules.

## Production persistence

`migrations/0002_tuition360_normalized.sql`,
`migrations/0003_student_guardian_metadata.sql`, and
`migrations/0004_t2_screening_history.sql` plus `worker/repositories/` provide
the production D1 path. Domain collections are stored in normalized tables
with explicit relationship columns, indexes, token hashes, a separate
screening-result table, and per-resource revisions. The validated domain JSON
payload remains in each row so existing service behavior is preserved while
SQL stays localized to the Worker repository.

`/api/state` remains only as a deprecated compatibility path. It is protected
by the reusable authorization adapter, applies same-origin checks to PUT, and
has no current production caller. It is not used for new features.

Students and enrolments use `worker/t1-api.ts`. The handler performs the auth
gate before parsing mutation bodies, applies the shared `EduTrackService` to a
D1-loaded snapshot, and writes scoped student or enrolment resources. The
client transport translates local service mutations into these command routes;
it does not send aggregate state for T1 writes.

Screenings use `worker/t2-api.ts`. Reads are permission-scoped and screening
mutations run through the same service in both modes. Production screening
completion validates the pinned assessment/rubric versions, writes the frozen
session, recommendation, report snapshot, student state, normalized screening
results, and application audit statements in one D1 batch. The browser sends
bounded screening queries and commands rather than aggregate `/api/state`
updates. Filtering on the current screening list is client-side over the
bounded authenticated resource response; the service remains the business
and isolation boundary.

The recommendation is a stable pair of curriculum definition/version IDs. The
screening and report retain that exact version, and the recommendation
enrolment records its source screening. Staff acceptance is authorized by
both `screenings.manage` and `enrolments.manage` before the T1 enrolment state
changes. Public parent report links remain a separate token trust boundary.

## Auth/admin integration boundary

The reusable module is consumed as `@zeren/reusable-auth` from the checked-in
private package artifact `packages/zeren-reusable-auth.tgz`. It remains the
owner of identity verification, ACTIVE-user enforcement, system roles,
permission checks, audit inserts, request IDs, runtime logging, security
middleware, admin APIs, and provisioning. Tuition360 owns only the application
manifest and the narrow adapter in
`worker/integration/access-control/route-guard.ts`.

`/api/admin/*` delegates to the reusable admin handler. The application-specific
sync route calls the reusable registry with the Tuition360 manifest. See
`docs/AUTH_INTEGRATION.md` and `docs/API_PERMISSIONS.md`.

## Framework and routes

The application uses React 19, Vinext, Vite, and a Cloudflare Worker. The
existing route surface is preserved: dashboard, students and nested Student
360 routes, screenings, curriculum, lessons, reviews, reports, content,
administration, access-denied, and parent report share routes.

## Safest migration sequence

1. Install the reusable package boundary and run its auth tests.
2. Register the Tuition360 permission manifest and default roles.
3. Apply package-owned auth migrations and the normalized Tuition360 migrations
   in a non-production environment.
4. Run authenticated provision -> access -> revoke tests and domain regression
   tests against the resource APIs and parent-report boundary.
5. Remove `/api/state` after confirming no external consumers remain.
6. Create Cloudflare resources, set secrets, apply migrations, and deploy only
   as an explicitly authorized later operation.
