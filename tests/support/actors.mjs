// Tuition360-specific test-support layer, sitting ABOVE the generic
// @zeren/test-harness package (packages/zeren-test-harness) — never the
// other way round. This factors out fixture-building that was duplicated
// byte-for-byte (or near enough) across several independently-written test
// files before this module existed: a D1-shaped stub answering exactly the
// @zeren/reusable-auth authorization queries (users/roles/permissions) for
// one staff actor with an explicit permission list, and the small
// Cloudflare-Access-shaped environment/JWT wiring built on top of it.
//
// This module knows Tuition360 concepts (a staff role, a permission string,
// the Cf-Access-Jwt-Assertion header, the reusable-auth table shapes) that
// @zeren/test-harness deliberately does not — see that package's own
// Non-goals. It belongs here, in tests/, not in packages/zeren-test-harness.
//
// Extracted while migrating tests/t6-api.test.mjs, tests/t7-api.test.mjs,
// tests/access-scope.test.mjs and tests/t11-golden-journey.test.mjs onto
// @zeren/test-harness (Z8) — each had its own copy of this exact stub.

import { signTestIdentityToken } from "../../packages/zeren-test-harness/src/identity.mjs";

export const BASE_ENVIRONMENT = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

const IDENTITY_ISSUER = "https://access.example.invalid";
const IDENTITY_AUDIENCE = "tuition360-test-audience";

/**
 * A D1-shaped adapter answering exactly the @zeren/reusable-auth
 * authorization queries (users/roles/permissions) for one staff actor
 * granted `permissions`. Defaults match the single-teacher-actor shape most
 * suites need; `role`/`userId`/`email` let a suite exercise more than one
 * actor (e.g. tests/access-scope.test.mjs's TEACHER-vs-CENTRE_ADMIN checks).
 */
export function staffAuthAdapter(permissions, { role = "TEACHER", userId = "user-1", email = "teacher@example.invalid" } = {}) {
  return {
    prepare(sql) {
      const execute = (values) => ({
        async first() {
          if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
          if (sql.includes("FROM users")) return { id: userId, email, display_name: "Staff", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
          return null;
        },
        async all() {
          if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: role, name: role, description: null, is_system: role === "SUPER_ADMIN" ? 1 : 0, manifest_key: role, source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
          if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
          return { results: [] };
        },
      });
      return { ...execute([]), bind(...values) { return execute(values); } };
    },
  };
}

/** Routes application-table SQL to `applicationD1` and every other (authorization-table) query to a `staffAuthAdapter`. */
export function withStaffAuth(applicationD1, permissions, actorOptions) {
  const authorization = staffAuthAdapter(permissions, actorOptions);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") || sql.includes("audit_events") ? applicationD1.prepare(sql) : authorization.prepare(sql);
    },
    batch: applicationD1.batch,
  };
}

/** Signs a real test identity token for a staff actor, through @zeren/test-harness. */
export async function staffIdentityToken(privateKey, email = "teacher@example.invalid") {
  return signTestIdentityToken(privateKey, { claims: { email }, issuer: IDENTITY_ISSUER, audience: IDENTITY_AUDIENCE });
}
