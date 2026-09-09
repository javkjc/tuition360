# Production deployment

Production mode remains prepared for a later Cloudflare deployment and was not
deployed. An isolated staging D1 named `tuition360-staging` and Worker named
`tuition360-staging` were validated on 2026-09-10 at the workers.dev hostname
documented in `docs/RELEASE_RC1.md`. No production D1, Access application,
custom domain, DNS record, or secret was created or modified.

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
`BEGIN`/`COMMIT` in the SQL file. The unreleased D1-compatible form now uses
equivalent `OR EXISTS` preflight predicates instead of one oversized compound
SELECT. The standalone `PRAGMA foreign_key_check` output statements in the
affected unreleased migrations use the D1-authorized table-valued form, and
0008 uses ordinary within-migration provenance-check objects because D1 does
not authorize temporary tables/triggers; those objects are still dropped
before completion. These changes preserve the schema, foreign keys,
uniqueness, provenance, and immutable/history protections. Do not mark a
migration applied after an error or after any non-empty foreign-key check.
Migration 0006 then creates the constrained Lesson foundation.

The real isolated staging rehearsal completed all 0001→0015 and 9001→9008
migrations with no pending ledger entries, 33 tables, 54 indexes, 19
triggers, and zero rows from `SELECT * FROM pragma_foreign_key_check`. D1
rejected `integrity_check` with `SQLITE_AUTH`; local SQLite returned `ok`, so
that platform limitation remains documented rather than bypassed. The
staging D1 also rejected a controlled six-arm compound SELECT and accepted
five; this is an observed staging behavior, not a generic documented limit.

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

The Worker entry point, staging D1 binding, normalized repository, resource
APIs, reusable auth integration, audit/logging/security adapters, production
mode, and safe configuration templates build locally. A successful build and
the isolated staging migration are not authenticated Access proof. Access
provisioning, concurrency/network behavior, authenticated route verification,
hosted golden journey, recovery, and production work remain out of scope for
this validation.
`/api/state` and generic resource PUT are already retired in source and return
HTTP 410; their live response still needs to be confirmed after deployment.
