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

1. Package or otherwise publish the reusable auth module as a real dependency
   available to this Worker. Do not copy its implementation into Tuition360.
2. Register TUITION360_ACCESS_CONTROL through the module's application
   registration contract. The manifest defines the Tuition360 permission keys
   and CENTRE_ADMIN/TEACHER application defaults; the module continues to own
   SUPER_ADMIN.
3. Implement the adapter behind
   worker/integration/access-control/route-guard.ts. It must call the module's
   ACTIVE-user and permission checks and return its normal denial response.
4. Add request-ID, security-header, runtime-log, and centralized audit hooks at
   the Worker boundary using the reusable module's existing contracts.
5. Review the transitional /api/state permission scope. Replace it with
   permission-scoped application APIs before exposing the full domain to
   teachers; keep the endpoint fail-closed until then.
6. Create D1 and apply migrations:

       npm run db:create
       npm run db:migrate

Use npm run db:migrate:local for a local migration rehearsal.

7. Bootstrap an authorized admin through the reusable module's supported
   process. npm run bootstrap-admin currently exits with a clear blocked
   status because that module is not packaged in this checkout.
8. Run authenticated provision -> access -> revoke tests, then deploy:

       npm run build
       npm run deploy

The final command is intentionally documented only. It was not run.

## Current production readiness boundary

The Worker entry point, D1 binding, migration directory, production mode, and
remote repository adapter build locally. Auth/RBAC/audit integration and a
normalized resource API remain NEEDS REVIEW; the state endpoint fails closed
until the reusable module is available. This distinction prevents a successful
build from being mistaken for an authenticated or live deployment proof.
