// Shared real-HTTP / real-migrated-SQLite test harness for the S2
// performance profiling scripts (and, transitively, every test file that
// imports it directly — see the "Consumers" note at the bottom). Reuses
// exactly the pattern already proven in tests/t11-golden-journey.test.mjs:
// node:sqlite DatabaseSync migrated with the real migration files, a thin
// D1-shaped adapter over it, a composite D1 that also answers the
// @zeren/reusable-auth authorization queries, and a real signed JWT
// identity token so every request in this profiling run goes through the
// actual worker route handlers exactly as production would.
//
// This is Tuition360's ADAPTER over the generic @zeren/test-harness module
// (packages/zeren-test-harness) — see Z5 in the Zeren Foundation session
// history. Everything genuinely dataset/app-agnostic (temporary-database
// creation + migration application, the D1-shaped SQLite adapter, JWT/JWKS
// test-identity plumbing, authenticated-request construction) now lives
// there; everything below is Tuition360-specific: which migration files to
// apply, what a Tuition360 permission string looks like, how to seed an
// EduTrackDatabase-shaped dataset, and how to answer the specific SQL
// queries @zeren/reusable-auth issues against its authorization tables.
// Every exported name and signature is unchanged, so no consuming test file
// needed to change.

import { createTestDatabase } from "../../packages/zeren-test-harness/src/database.mjs";
import { sqliteD1Adapter, withQueryCounter as withQueryCounterGeneric } from "../../packages/zeren-test-harness/src/d1-adapter.mjs";
import { generateTestKeyPair, signTestIdentityToken, mockJwksEndpoint } from "../../packages/zeren-test-harness/src/identity.mjs";
import { createAuthenticatedRequestFactory } from "../../packages/zeren-test-harness/src/http.mjs";

import { extractTuition360Resource } from "../../app/data/api-contract.ts";
import { D1EduTrackRepository } from "../../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../../worker/integration/access-control/access-scope.ts";

export const MIGRATION_FILES = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
  "0013_take_home_notes.sql", "0014_q4_query_indexes.sql", "0015_dashboard_activity_index.sql",
];

const MIGRATIONS_DIR = new URL("../../migrations/", import.meta.url);

/** Test-only shim table the real D1 schema doesn't have — see `createMigratedDatabase`. */
const AUDIT_EVENTS_SHIM_SQL =
  "CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)";

export const BASE_ENVIRONMENT = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

export const ALL_PERMISSIONS = [
  "students.manage", "students.read",
  "screenings.manage", "screenings.read",
  "enrolments.manage", "enrolments.read",
  "lessons.manage", "lessons.read",
  "take_home_notes.manage", "take_home_notes.read",
  "reviews.manage", "reviews.read",
  "reports.manage", "reports.read", "reports.publish",
  "parent_reports.manage",
  "curricula.read", "curricula.manage",
  "dashboard.read",
];

/** Wraps a query counter around every .prepare() call issued against a D1-shaped adapter. Thin re-export of the generic helper — kept here so existing imports of `withQueryCounter` from this file don't need to change. */
export function withQueryCounter(d1) {
  return withQueryCounterGeneric(d1);
}

export function d1Adapter(database) {
  return sqliteD1Adapter(database);
}

function authAdapter(permissions) {
  return {
    prepare(sql) {
      const execute = (values) => ({
        async first() {
          if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
          if (sql.includes("FROM users")) return { id: "user-1", email: "teacher@example.invalid", display_name: "Teacher", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
          return null;
        },
        async all() {
          // name: "CENTRE_ADMIN" (not role_key — actor.roles is built from role.name,
          // see @zeren/reusable-auth/worker/auth/identity.js) so resolveAccessScope
          // grants FULL_ACCESS_SCOPE, matching the centre-wide profile of routes like
          // Administration and the Dashboard that a scoped TEACHER role would 404/filter.
          if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "CENTRE_ADMIN", name: "CENTRE_ADMIN", description: null, is_system: 0, manifest_key: "CENTRE_ADMIN", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
          if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
          return { results: [] };
        },
      });
      return { ...execute([]), bind(...values) { return execute(values); } };
    },
  };
}

/** Builds a fresh, migrated in-memory (or file-backed) SQLite DB with the audit_events shim table t11 uses. Delegates temporary-database creation and migration application to @zeren/test-harness. */
export async function createMigratedDatabase(location = ":memory:") {
  return createTestDatabase({ migrationsDir: MIGRATIONS_DIR, migrationFiles: MIGRATION_FILES, location, bootstrapSql: [AUDIT_EVENTS_SHIM_SQL] });
}

/** Seeds the migrated DB from a full EduTrackDatabase-shaped dataset, going through the real repository write path (replaceResource) resource-by-resource in dependency order, exactly like the existing d1-repository / t11 test helpers do. */
export async function seedDatabase(database, dataset) {
  const d1 = sqliteD1Adapter(database);
  const repository = new D1EduTrackRepository(d1, FULL_ACCESS_SCOPE);
  const order = ["students", "curricula", "screenings", "enrolments", "lessons", "assignments", "reviews", "reports", "dashboard"];
  for (const resource of order) {
    const envelope = extractTuition360Resource(dataset, resource);
    const revision = await repository.replaceResource(envelope, 0);
    if (revision === null) throw new Error(`seed failed writing resource ${resource}`);
  }
  database.prepare(
    "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
  ).run("user-1", "STF-tan", "2026-01-01T00:00:00.000Z");
  return d1;
}

/**
 * Some worker route handlers (resource-api's handleResourceRequest) don't
 * accept an injectable keySet, so instead of forking route dispatch by
 * handler we monkeypatch global fetch to answer the remote JWKS endpoint
 * @zeren/reusable-auth falls back to (https://<team-domain>/cdn-cgi/access/certs)
 * with our own generated test keypair's public JWK. Every handler — options
 * or not — then verifies against the same real signed JWT the same way
 * production would against Cloudflare Access. Delegates key generation and
 * JWKS-endpoint mocking to @zeren/test-harness; the issuer/audience/team-domain
 * shape is Tuition360's own (Cloudflare Access), so it stays here.
 */
export async function buildAuthOptions() {
  const { privateKey, publicKey } = await generateTestKeyPair();
  const jwksUrl = `https://${BASE_ENVIRONMENT.CLOUDFLARE_ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`;
  await mockJwksEndpoint(jwksUrl, publicKey);
  return { privateKey, options: { keySet: async () => publicKey } };
}

export async function identityToken(privateKey) {
  return signTestIdentityToken(privateKey, {
    claims: { email: "teacher@example.invalid" },
    issuer: "https://access.example.invalid",
    audience: "tuition360-test-audience",
  });
}

export function compositeD1(applicationD1, permissions) {
  const authorization = authAdapter(permissions);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") || sql.includes("audit_events") ? applicationD1.prepare(sql) : authorization.prepare(sql);
    },
    batch: applicationD1.batch,
  };
}

export function makeCaller(privateKey, environment) {
  const requestAs = createAuthenticatedRequestFactory({
    baseUrl: "https://tuition.example.invalid",
    authHeaderName: "Cf-Access-Jwt-Assertion",
    tokenProvider: () => identityToken(privateKey),
    originHeaderValue: "https://tuition.example.invalid",
  });
  return async function call(method, path, body) {
    const request = await requestAs(method, path, body);
    return { request, environment };
  };
}

// ---------------------------------------------------------------------------
// Consumers (informational — see docs/implementation/DATA_EXCHANGE_BOUNDARY.md
// and the Z5 report for the fuller harness-boundary write-up): every test
// file importing this module keeps working unchanged, since the exports
// above are identical to before this file delegated to @zeren/test-harness.
// tests/import-export-api.test.mjs, tests/curriculum-import.test.mjs,
// tests/t11-golden-journey.test.mjs, tests/s3-stability.test.mjs, and others
// import this file directly.
// ---------------------------------------------------------------------------
