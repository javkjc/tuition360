# Production deployment

Production mode is prepared for a later Cloudflare deployment but was not
deployed during this retrofit. No D1 database, Access application, route, or
secret was created.

## Configuration

wrangler.jsonc is safe to commit and contains placeholders for the D1 database
and Cloudflare Access values. wrangler.example.jsonc is the shareable template.
.env.example documents local mode selection without including credentials.

Replace placeholders only in an authorized deployment environment. Do not put
Access tokens, JWTs, API keys, account secrets, or real student/customer data
in source control.

## Later setup order

1. Install dependencies from the checked-in private package artifact with
   `npm install`. Tuition360 references only `@zeren/reusable-auth` through
   `packages/zeren-reusable-auth.tgz`; no sibling `zeren-products` checkout is
   required, and its implementation is not copied into Tuition360.
2. Register TUITION360_ACCESS_CONTROL through the module's application
   registration contract. The manifest defines the Tuition360 permission keys
   and CENTRE_ADMIN/TEACHER application defaults; the module continues to own
   SUPER_ADMIN.
3. The Worker adapter already calls the module's ACTIVE-user and permission
   checks, and the resource APIs already apply request IDs, security headers,
   runtime logging, audit, and same-origin mutation checks. Students and
   enrolments use domain-oriented command routes with the same checks.
4. Apply auth and Tuition360 D1 migrations:

       npm run db:create
       npm run db:migrate

Use npm run db:migrate:local for a local migration rehearsal.

If no real Tuition360 D1 has ever applied migration 0005, replacing 0005
before deployment is safer than layering another correction migration. It
performs preflight validation, preserves historical IDs and payloads, and
relies on Wrangler/D1 migration rollback semantics rather than embedding
`BEGIN`/`COMMIT` in the SQL file. Do not mark the migration applied after an
error or after any non-empty `PRAGMA foreign_key_check`. Migration 0006 then
creates the constrained Lesson foundation. The local suite exercises valid
upgrade, orphan rejection, copy failure/recovery, and FK checks; a real
staging D1 rehearsal is still required before production.

If 0005 fails, leave it pending, use the reported resource type and safe
constraint error to repair the legacy row, and rerun the same migration after
rehearsing the repaired data locally. The migration runner must roll back the
rename/copy operation; do not manually drop a legacy table or mark 0005
applied after a failed attempt. If a deployment runner reports an ambiguous
outcome, stop and verify the migration history and `PRAGMA foreign_key_check`
before retrying.

Before enabling Lesson Delivery in a deployed centre, rehearse the T3 typed
Lesson routes against a migrated staging D1: list by enrolment, save progress,
complete the current session, retry start/complete, reject stale revisions, and
confirm audit rollback. Confirm `lessons.read` and `lessons.manage` through the
authenticated Access path; completion also requires `enrolments.manage`.

5. Bootstrap an authorized admin through the reusable module's supported
   process:

       npm run bootstrap-admin -- --email admin@example.com --name "Centre Admin" --database tuition360-production

   The command is a dry-run unless explicit apply flags are supplied.
6. Register application permissions and defaults through the reusable access
   control sync after the first active SUPER_ADMIN is available:

       curl -X POST -H 'Origin: https://REPLACE_WITH_PRODUCTION_HOSTNAME' \
         https://REPLACE_WITH_PRODUCTION_HOSTNAME/api/admin/access-control/sync

   Use the authenticated deployment tooling rather than raw role or permission
   SQL. The sync registers the Tuition360 manifest, CENTRE_ADMIN, and TEACHER.
7. Run authenticated provision -> access -> revoke tests, then deploy:

       npm run build
       npm run deploy

The final command is intentionally documented only. It was not run.

The public parent-report route remains outside Access: `GET` resolves a hashed,
active bearer token and `POST` records only a token-bound existing decision
after same-origin validation. It never exposes internal roles, permissions,
or unscoped student data.

## Current production readiness boundary

The Worker entry point, D1 binding, normalized repository, resource APIs,
reusable auth integration, audit/logging/security adapters, production mode,
and safe configuration templates build locally. A successful build is not live
deployment or authenticated Access proof. Live infrastructure, Access
provisioning, D1 migration rehearsal, concurrency/network behavior, and
authenticated route verification remain deployment-stage verification items.
`/api/state` and generic resource PUT are already retired in source and return
HTTP 410; their live response still needs to be confirmed after deployment.
