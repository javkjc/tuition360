import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleReviewRequest, reviewMutationPermissions } from "../worker/review-api.ts";

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

async function identityToken(privateKey) {
  return new SignJWT({ email: "teacher@example.invalid" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://access.example.invalid")
    .setAudience("tuition360-test-audience")
    .setIssuedAt(1700000000)
    .setExpirationTime(4102444800)
    .sign(privateKey);
}

function authDatabase(permissions) {
  return {
    prepare(sql) {
      const execute = (values) => ({
        async first() {
          if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
          if (sql.includes("FROM users")) return { id: "user-1", email: "teacher@example.invalid", display_name: "Teacher", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
          return null;
        },
        async all() {
          if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "TEACHER", name: "Teacher", description: null, is_system: 0, manifest_key: "TEACHER", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
          if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
          return { results: [] };
        },
      });
      return { ...execute([]), bind(...values) { return execute(values); } };
    },
  };
}

const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0010_staff_identity_link.sql",
  "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
];

async function applicationDatabase() {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) {
    const sql = await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
    database.exec(sql);
  }
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  const d1 = {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() { database.prepare(sql).run(...values); return { success: true, meta: { changes: 1 } }; },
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
  const repository = new D1EduTrackRepository(d1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  database.prepare(
    "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
  ).run("user-1", "STF-tan", "2026-01-01T00:00:00.000Z");
  return { database, d1 };
}

function compositeDatabase(application, permissions) {
  const authorization = authDatabase(permissions);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") || sql.includes("audit_events")
        ? application.d1.prepare(sql)
        : authorization.prepare(sql);
    },
    batch: application.d1.batch,
  };
}

test("review completion requires the side-effect permissions", () => {
  assert.deepEqual(reviewMutationPermissions("start"), ["reviews.manage"]);
  assert.deepEqual(reviewMutationPermissions("update"), ["reviews.manage"]);
  assert.deepEqual(reviewMutationPermissions("complete", "mid_review"), ["reviews.manage", "reports.manage", "reports.publish"]);
  assert.deepEqual(reviewMutationPermissions("complete", "final_review"), ["reviews.manage", "reports.manage", "reports.publish", "enrolments.manage"]);
});

test("review API is authenticated and fails closed for missing permissions", async () => {
  const unauthenticated = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews"),
    { ...baseEnvironment, DB: authDatabase(["reviews.read"]) },
    [],
  );
  assert.equal(unauthenticated?.status, 401);

  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const denied = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-1/start", { method: "POST", headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid" } }),
    { ...baseEnvironment, DB: authDatabase(["reviews.read"]) },
    ["REV-1", "start"],
    { keySet: async () => publicKey },
  );
  assert.equal(denied?.status, 403);
  assert.deepEqual(await denied?.json(), { error: "permission_denied" });
});

test("review API rejects omitted and stale entity revisions without completion side effects", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = {
    ...baseEnvironment,
    DB: compositeDatabase(application, ["reviews.read", "reviews.manage", "reports.manage", "reports.publish", "enrolments.manage"]),
  };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };
  const missingRevision = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-r-e1-final/complete", {
      method: "POST",
      headers,
      body: JSON.stringify({ review: { scores: ["80", "80", "80", "80"], observations: "No revision", outcome: "completed", recommendation: null } }),
    }),
    environment,
    ["REV-r-e1-final", "complete"],
    { keySet: async () => publicKey },
  );
  assert.equal(missingRevision?.status, 400);
  assert.equal(application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get("ENR-r-1").status, "in_progress");

  const started = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-r-e1-final/start", { method: "POST", headers, body: JSON.stringify({ revision: 1, expectedRevisions: { reviews: 1 } }) }),
    environment,
    ["REV-r-e1-final", "start"],
    { keySet: async () => publicKey },
  );
  assert.equal(started?.status, 200);
  const invalidRecommendation = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-r-e1-final", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ revision: 2, expectedRevisions: { reviews: 2 }, review: { scores: ["80", "80", "80", "80"], observations: "Invalid recommendation", outcome: "progressing", recommendation: 42 } }),
    }),
    environment,
    ["REV-r-e1-final"],
    { keySet: async () => publicKey },
  );
  assert.equal(invalidRecommendation?.status, 400);
  const saved = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-r-e1-final", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ revision: 2, expectedRevisions: { reviews: 2 }, review: { scores: ["80", "80", "80", "80"], observations: "Saved revision", outcome: "progressing", recommendation: "Continue" } }),
    }),
    environment,
    ["REV-r-e1-final"],
    { keySet: async () => publicKey },
  );
  assert.equal(saved?.status, 200);
  const staleCompletion = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-r-e1-final/complete", {
      method: "POST",
      headers,
      body: JSON.stringify({ revision: 2, expectedRevisions: { reviews: 3, reports: 1, enrolments: 1 }, review: { scores: ["80", "80", "80", "80"], observations: "Stale", outcome: "completed", recommendation: "Stale" } }),
    }),
    environment,
    ["REV-r-e1-final", "complete"],
    { keySet: async () => publicKey },
  );
  assert.equal(staleCompletion?.status, 409);
  assert.deepEqual(await staleCompletion?.json(), { error: "resource_conflict", revisions: { reviews: 3 } });
  assert.equal(application.database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get("REV-r-e1-final").status, "in_progress");
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_report_versions WHERE review_id = ?").get("REV-r-e1-final").count, 0);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM audit_events").get().count, 2);

  const completed = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-r-e1-final/complete", {
      method: "POST",
      headers,
      body: JSON.stringify({ revision: 3, expectedRevisions: { reviews: 3, reports: 1, enrolments: 1 }, review: { scores: ["80", "80", "80", "80"], observations: "Final current values", outcome: "needs_support", recommendation: "Continue targeted practice" } }),
    }),
    environment,
    ["REV-r-e1-final", "complete"],
    { keySet: async () => publicKey },
  );
  assert.equal(completed?.status, 200);
  const reportCount = application.database.prepare("SELECT count(*) AS count FROM tuition360_report_versions WHERE review_id = ?").get("REV-r-e1-final").count;
  const auditCount = application.database.prepare("SELECT count(*) AS count FROM audit_events").get().count;
  const activityCount = application.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count;
  const repeated = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-r-e1-final/complete", {
      method: "POST",
      headers,
      body: JSON.stringify({ revision: 4, expectedRevisions: { reviews: 4 }, review: { scores: ["10", "10", "10", "10"], observations: "Ignored repeated payload", outcome: "completed", recommendation: null } }),
    }),
    environment,
    ["REV-r-e1-final", "complete"],
    { keySet: async () => publicKey },
  );
  assert.equal(repeated?.status, 200);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_report_versions WHERE review_id = ?").get("REV-r-e1-final").count, reportCount);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM audit_events").get().count, auditCount);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count, activityCount);
});

test("review completion permission checks cover report and enrolment side effects", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const response = await handleReviewRequest(
    new Request("https://tuition.example.invalid/api/reviews/REV-r-e1-final/complete", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ revision: 1, expectedRevisions: { reviews: 1, reports: 1, enrolments: 1 }, review: { scores: ["80", "80", "80", "80"], observations: "Denied", outcome: "completed", recommendation: null } }),
    }),
    { ...baseEnvironment, DB: compositeDatabase(application, ["reviews.manage"]) },
    ["REV-r-e1-final", "complete"],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 403);
  assert.equal(application.database.prepare("SELECT status FROM tuition360_reviews WHERE id = ?").get("REV-r-e1-final").status, "due");
  assert.equal(application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get("ENR-r-1").status, "in_progress");
});
