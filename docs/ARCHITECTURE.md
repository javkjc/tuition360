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
| Worker state API | New D1 JSON-envelope persistence seam | REFACTOR later into resource APIs |
| D1 schema | Previously empty | REPLACE with the additive snapshot migration |
| Auth/RBAC/admin/audit | No active implementation in this checkout | INTEGRATE reusable module, do not duplicate |
| Demo seed | Existing deterministic relational seed | KEEP, sanitize and label |
| Wrangler route/account values | Included a live-looking legacy hostname | REMOVE and parameterize |

## Shared runtime flow

    UI route/component
      -> useEduTrackDatabase / useEduTrackService
        -> EduTrackService
          -> EduTrackRepository
            -> StorageAdapter

    demo         -> MemoryStorageAdapter + LocalSnapshotStorageAdapter + seed
    production   -> RemoteStorageAdapter -> Worker /api/state -> D1
                                       -> reusable auth/RBAC/audit adapter

The UI does not import D1 bindings, Worker secrets, or Cloudflare Access. The
production adapter uses the same repository and service contracts as demo. The
demo adapter uses the same seed and service, and reset replaces the complete
snapshot rather than implementing a second set of business rules.

## Production persistence seam

db/schema.ts and migrations/0001_edutrack_snapshots.sql define one D1 snapshot
row with an integer revision and JSON payload. worker/state-api.ts validates the
payload against the shared database shape and uses optimistic revision checks
for writes. This is an incremental deployment seam for the existing relational
domain model, not a claim that the final normalized D1 schema has been
completed.

The state endpoint currently returns 503 auth_module_not_integrated unless a
reusable auth-module adapter is provided. This is deliberate fail-closed
behavior: the Worker cannot expose all student state anonymously while the
reusable module remains an unpublished sibling repository dependency.

## Auth/admin integration boundary

The reusable module remains the owner of identity verification, ACTIVE-user
enforcement, system roles, permission checks, audit inserts, request IDs,
runtime logging, and security middleware. Tuition360 owns only the application
manifest in worker/integration/access-control/application-manifest.ts.

When the reusable module is packaged, the Worker should register that manifest,
adapt requireActiveUser and requirePermission to
Tuition360AuthModuleAdapter, and add protected application resource routes.
Users, Roles, and Audit administration should then be exposed by the module's
existing admin contracts rather than copied into Tuition360. See the deployment
document for the required order.

## Framework and routes

The application uses React 19, Vinext, Vite, and a Cloudflare Worker. The
existing route surface is preserved: dashboard, students and nested Student
360 routes, screenings, curriculum, lessons, reviews, reports, content,
administration, access-denied, and parent report share routes.

## Safest migration sequence

1. Package the reusable auth module without changing its SUPER_ADMIN semantics.
2. Register the Tuition360 permission manifest and default roles.
3. Wire request IDs, security middleware, ACTIVE-user checks, RBAC, audit, and
   runtime logging around protected Worker/resource routes.
4. Apply the D1 migration in a non-production environment and replace the
   transitional aggregate endpoint with permission-scoped resource APIs.
5. Run authenticated provision -> access -> revoke tests and domain regression
   tests.
6. Create Cloudflare resources, set secrets, apply migrations, and deploy only
   as an explicitly authorized later operation.
