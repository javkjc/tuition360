// Shared real-HTTP / real-migrated-SQLite test harness for the S2
// performance profiling scripts. Reuses exactly the pattern already proven
// in tests/t11-golden-journey.test.mjs: node:sqlite DatabaseSync migrated
// with the real migration files, a thin D1-shaped adapter over it, a
// composite D1 that also answers the @zeren/reusable-auth authorization
// queries, and a real signed JWT identity token so every request in this
// profiling run goes through the actual worker route handlers exactly as
// production would.

import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT, exportJWK } from "jose";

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

/** Wraps a query counter around every .prepare() call issued against a D1-shaped adapter. */
export function withQueryCounter(d1) {
  const state = { count: 0, log: [] };
  const wrapped = {
    prepare(sql) {
      const inner = d1.prepare(sql);
      state.count += 1;
      if (state.log.length < 5000) state.log.push(sql);
      return {
        bind(...values) {
          const bound = inner.bind(...values);
          return {
            first: (...args) => bound.first(...args),
            all: (...args) => bound.all(...args),
            run: (...args) => bound.run(...args),
            raw: (...args) => bound.raw(...args),
          };
        },
        first: (...args) => inner.first(...args),
        all: (...args) => inner.all(...args),
        run: (...args) => inner.run(...args),
        raw: (...args) => inner.raw(...args),
      };
    },
    batch: d1.batch?.bind(d1),
  };
  return { d1: wrapped, state };
}

export function d1Adapter(database) {
  return {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() {
          const result = database.prepare(sql).run(...values);
          return { success: true, meta: { changes: Number(result.changes ?? 0) } };
        },
        raw() { return []; },
      });
      return { ...statement([]), bind(...values) { return statement(values); }, raw() { return []; } };
    },
    async batch(statements) {
      database.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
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

/** Builds a fresh, migrated in-memory (or file-backed) SQLite DB with the audit_events shim table t11 uses. */
export async function createMigratedDatabase(location = ":memory:") {
  const database = new DatabaseSync(location);
  for (const filename of MIGRATION_FILES) {
    database.exec(await readFile(new URL(`../../migrations/${filename}`, import.meta.url), "utf8"));
  }
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  return database;
}

/** Seeds the migrated DB from a full EduTrackDatabase-shaped dataset, going through the real repository write path (replaceResource) resource-by-resource in dependency order, exactly like the existing d1-repository / t11 test helpers do. */
export async function seedDatabase(database, dataset) {
  const d1 = d1Adapter(database);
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
 * production would against Cloudflare Access.
 */
export async function buildAuthOptions() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  const jwksUrl = `https://${BASE_ENVIRONMENT.CLOUDFLARE_ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === jwksUrl) return new Response(JSON.stringify({ keys: [{ ...jwk, alg: "RS256", use: "sig" }] }), { headers: { "content-type": "application/json" } });
    return realFetch(input, init);
  };
  return { privateKey, options: { keySet: async () => publicKey } };
}

export async function identityToken(privateKey) {
  return new SignJWT({ email: "teacher@example.invalid" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://access.example.invalid")
    .setAudience("tuition360-test-audience")
    .setIssuedAt(1700000000)
    .setExpirationTime(4102444800)
    .sign(privateKey);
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
  return async function call(method, path, body) {
    const token = await identityToken(privateKey);
    const headers = { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" };
    if (method !== "GET") headers.Origin = "https://tuition.example.invalid";
    const request = new Request(`https://tuition.example.invalid${path}`, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { request, environment };
  };
}
