# Tuition360 auth integration

Tuition360 consumes the private `@zeren/reusable-auth@0.1.0` package from the
repository-controlled `packages/zeren-reusable-auth.tgz` artifact. The package
exports the module's existing auth, RBAC, audit, logging, security, admin,
provisioning, and migration contracts. Tuition360 owns an adapter and
application manifest; it does not reimplement security semantics or copy auth
source files. No sibling `zeren-products` checkout is required.

To upgrade it, build a new versioned artifact in the reusable-auth repository
with `npm pack`, replace the checked-in artifact, and run `npm install` in this
repository. The package remains private and is never fetched from public npm.

## Ownership

The reusable module owns:

- Cloudflare Access JWT verification and identity retrieval
- ACTIVE/DISABLED user lifecycle enforcement
- system permissions and roles, including `SUPER_ADMIN`
- role and permission resolution
- Users, Roles, and Audit administration
- audit persistence and sanitization
- runtime logging and request IDs
- same-origin mutation checks and security headers
- Cloudflare Access provisioning

Tuition360 owns application permissions, application default roles, resource
route mapping, domain services, and D1 business repositories.

## Authenticated request pipeline

    Access -> reusable requireActiveUser -> D1 auth user
      -> reusable requirePermission -> Tuition360 domain service/repository

`worker/integration/access-control/route-guard.ts` is the narrow adapter. It
returns the reusable authenticated actor and request ID to resource handlers.
No handler accepts actor identity, roles, permissions, or email from request
body or client headers. Missing identity and inactive/unprovisioned users fail
closed.

Authenticated mutations also pass reusable same-origin protection. All Worker
responses pass reusable security headers. Unexpected authorization,
persistence, and Worker failures use sanitized reusable runtime logging.

## Admin and synchronization

`/api/admin/*` delegates to the reusable admin handler. Tuition360's one
application-specific route, `/api/admin/access-control/sync`, requires an
active `SUPER_ADMIN` and calls the reusable registry sync with the Tuition360
manifest. Users/Roles/Audit functionality is not duplicated in this repo.

Auth migrations are exposed by the reusable package and staged into ignored
`migrations/9001_...` files by `npm run db:sync-auth-migrations` before
migration commands. Raw role/permission SQL is not required for application
registration.

The installed package also supplies `scripts/bootstrap-admin.mjs`; Tuition360's
`npm run bootstrap-admin` delegates to it without a source-repository path.

## Demo boundary

Demo mode does not construct this adapter, import Worker runtime configuration,
or call Access/D1. It uses the shared domain service over synthetic local
state. Production-only imports stay in Worker/server paths and the demo bundle
scan is part of the test suite.
