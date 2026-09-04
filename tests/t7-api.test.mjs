import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { handleNextCurriculumRequest } from "../worker/next-curriculum-api.ts";

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};
const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
];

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

function d1(database) {
  return {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() { const result = database.prepare(sql).run(...values); return { success: true, meta: { changes: Number(result.changes ?? 0) } }; },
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

async function applicationDatabase() {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  const applicationD1 = d1(database);
  const repository = new D1EduTrackRepository(applicationD1);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  return { database, applicationD1 };
}

function compositeDatabase(application, permissions) {
  const authorization = authDatabase(permissions);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") || sql.includes("audit_events") ? application.applicationD1.prepare(sql) : authorization.prepare(sql);
    },
    batch: application.applicationD1.batch,
  };
}

async function request(privateKey, path, body) {
  const token = await identityToken(privateKey);
  return new Request(`https://tuition.example.invalid${path}`, {
    method: "POST",
    headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const allPermissions = ["enrolments.manage", "reviews.read", "curricula.read"];

test("T7 API enforces permissions, exact provenance, and exact target version", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, allPermissions) };
  const body = { studentId: "STU-0001", sourceReviewId: "REV-j-e1-final", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", expectedRevisions: { enrolments: 1, reviews: 1 } };
  const created = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", body), environment, ["ENR-j-1", "next"], options);
  assert.equal(created?.status, 200);
  const createdJson = await created?.json();
  const next = createdJson.patch.enrolments[0];
  assert.equal(next.studentId, "STU-0001");
  assert.equal(next.curriculumVersionId, "CV-acp-c-v1");
  assert.equal(next.previousEnrolmentId, "ENR-j-1");
  assert.equal(next.sourceReviewId, "REV-j-e1-final");
  assert.equal(next.status, "enrolled");
  const auditCount = application.database.prepare("SELECT count(*) AS count FROM audit_events").get().count;
  const activityCount = application.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count;
  const repeated = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", body), environment, ["ENR-j-1", "next"], options);
  assert.equal(repeated?.status, 200);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_enrolments WHERE previous_enrolment_id = ?").get("ENR-j-1").count, 1);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM audit_events").get().count, auditCount);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count, activityCount);

  const wrongStudent = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", { ...body, studentId: "STU-0002", expectedRevisions: { enrolments: 2, reviews: 1 } }), environment, ["ENR-j-1", "next"], options);
  assert.equal(wrongStudent?.status, 400);
  const wrongVersion = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", { ...body, curriculumId: "CUR-fdp-b", expectedRevisions: { enrolments: 2, reviews: 1 } }), environment, ["ENR-j-1", "next"], options);
  assert.equal(wrongVersion?.status, 400);
});

test("T7 API rejects stale source revisions and missing side-effect permissions", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const body = { sourceReviewId: "REV-j-e1-final", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", expectedRevisions: { enrolments: 0, reviews: 1 } };
  const stale = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", body), { ...baseEnvironment, DB: compositeDatabase(application, allPermissions) }, ["ENR-j-1", "next"], options);
  assert.equal(stale?.status, 409);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_enrolments WHERE previous_enrolment_id IS NOT NULL").get().count, 0);
  const denied = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", { ...body, expectedRevisions: { enrolments: 1, reviews: 1 } }), { ...baseEnvironment, DB: compositeDatabase(application, ["reviews.read", "curricula.read"]) }, ["ENR-j-1", "next"], options);
  assert.equal(denied?.status, 403);
});

test("T7 API rejects an incomplete source review and does not add a child", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const response = await handleNextCurriculumRequest(
    await request(privateKey, "/api/enrolments/ENR-r-1/next", { sourceReviewId: "REV-r-e1-final", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", expectedRevisions: { enrolments: 1, reviews: 1 } }),
    { ...baseEnvironment, DB: compositeDatabase(application, allPermissions) },
    ["ENR-r-1", "next"],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 400);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_enrolments WHERE previous_enrolment_id IS NOT NULL").get().count, 0);
});
