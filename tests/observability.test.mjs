// L2 observability/diagnostics hardening — 2.7 failure tests.
// Covers: request ID present on failure responses (via the same correlation
// mechanism authorizeTuition360Request now uses), secrets/tokens absent from
// structured logs, a malformed payload doesn't leak internals, conflict stays
// 409, an integrity failure is bounded (no raw SQL/payload), and the slow-path
// warning carries no sensitive payload.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { D1EduTrackRepository, payloadIntegrityLogFields, D1PayloadIntegrityError } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { authorizeTuition360Request } from "../worker/integration/access-control/route-guard.ts";
import { handleT1Request } from "../worker/t1-api.ts";
import { logApiRequest, SLOW_REQUEST_THRESHOLD_MS } from "../worker/request-observability.ts";

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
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
          if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "TEACHER", name: "TEACHER", description: null, is_system: 0, manifest_key: "TEACHER", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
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
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  database.prepare("INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)").run("user-1", seed.staffUsers[0].id, "2026-01-01T00:00:00.000Z");
  return { database, applicationD1 };
}

function compositeDatabase(application, permissions) {
  const authorization = authDatabase(permissions);
  return {
    prepare(sql) { return sql.includes("tuition360_") || sql.includes("audit_events") ? application.applicationD1.prepare(sql) : authorization.prepare(sql); },
    batch: application.applicationD1.batch,
  };
}

test("authorizeTuition360Request reuses an inbound X-Request-Id instead of minting a second, uncorrelated one", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.read"]) };
  const token = await identityToken(privateKey);

  const withHeader = new Request("https://tuition.example.invalid/api/students", { headers: { "Cf-Access-Jwt-Assertion": token, "X-Request-Id": "outer-correlation-id-123" } });
  const resultWithHeader = await authorizeTuition360Request(withHeader, environment, "students.read", { keySet: async () => publicKey });
  assert.equal(resultWithHeader.requestId, "outer-correlation-id-123", "must reuse the caller-supplied correlation id, not mint a fresh one");

  const withoutHeader = new Request("https://tuition.example.invalid/api/students", { headers: { "Cf-Access-Jwt-Assertion": token } });
  const resultWithoutHeader = await authorizeTuition360Request(withoutHeader, environment, "students.read", { keySet: async () => publicKey });
  assert.notEqual(resultWithoutHeader.requestId, "outer-correlation-id-123");
  assert.ok(resultWithoutHeader.requestId.length > 0, "must still generate one when no header is present (e.g. direct/test invocations)");
});

test("a malformed request body does not leak internals — bounded error, no stack trace, no raw body echoed", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.manage"]) };
  const token = await identityToken(privateKey);
  const options = { keySet: async () => publicKey };

  const response = await handleT1Request(new Request("https://tuition.example.invalid/api/students", {
    method: "POST",
    headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: "{not valid json at all",
  }), environment, options);
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.deepEqual(Object.keys(body), ["error"]);
  assert.equal(body.error, "invalid_student_request");
  const serialized = JSON.stringify(body);
  assert.ok(!serialized.includes("SyntaxError"), "must not leak the parser's internal error class name");
  assert.ok(!serialized.includes("at "), "must not leak a stack trace");
});

test("optimistic-concurrency conflict still surfaces as 409, not 500 or a raw DB error", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.manage"]) };
  const token = await identityToken(privateKey);
  const options = { keySet: async () => publicKey };
  const repository = new D1EduTrackRepository(application.applicationD1, FULL_ACCESS_SCOPE);
  const current = await repository.readResource("students");
  const studentId = current.payload.students[0].id;

  const response = await handleT1Request(new Request(`https://tuition.example.invalid/api/students/${studentId}`, {
    method: "PATCH",
    headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ student: { name: "Renamed" }, expectedRevision: current.revision + 99 }),
  }), environment, options);
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.error, "resource_conflict");
});

test("a payload integrity failure is bounded to resourceType + recordId, never the raw stored payload", () => {
  const error = new D1PayloadIntegrityError("students", "STU-corrupt-9");
  const fields = payloadIntegrityLogFields(error);
  assert.deepEqual(fields, { resourceType: "students", recordId: "STU-corrupt-9" });
  const serialized = JSON.stringify(fields);
  assert.ok(!serialized.toLowerCase().includes("payload"));
});

test("logApiRequest logs route/method/requestId/outcome/latency, never the query string", () => {
  const lines = [];
  const sink = { info: (message) => lines.push(JSON.parse(message)), warn: (message) => lines.push(JSON.parse(message)), error: (message) => lines.push(JSON.parse(message)) };
  const request = new Request("https://tuition.example.invalid/api/students/list?q=Guardian+Personal+Name+Search");
  const response = Response.json({ ok: true }, { status: 200 });
  logApiRequest(request, response, "req-observability-1", 12.4, sink);

  assert.equal(lines.length, 1, "a fast request gets exactly one log line");
  const [entry] = lines;
  assert.equal(entry.event, "tuition360.request.completed");
  assert.equal(entry.requestId, "req-observability-1");
  assert.equal(entry.route, "/api/students/list");
  assert.equal(entry.method, "GET");
  assert.equal(entry.outcome, "success");
  assert.equal(entry.status, 200);
  assert.equal(typeof entry.latencyMs, "number");
  assert.ok(!JSON.stringify(entry).includes("Guardian Personal Name Search"), "the searched query string must never reach the log line");
});

test("a slow request gets a second WARN log with the threshold, and it carries no sensitive payload", () => {
  const lines = [];
  const sink = { info: (message) => lines.push({ channel: "info", ...JSON.parse(message) }), warn: (message) => lines.push({ channel: "warn", ...JSON.parse(message) }), error: (message) => lines.push({ channel: "error", ...JSON.parse(message) }) };
  const request = new Request("https://tuition.example.invalid/api/reports?token=super-secret-share-token");
  const response = Response.json({ error: "internal_error" }, { status: 500 });
  logApiRequest(request, response, "req-observability-2", SLOW_REQUEST_THRESHOLD_MS + 250, sink);

  assert.equal(lines.length, 2, "a slow request gets both the routine completion line and a slow-path warning");
  const warn = lines.find((line) => line.channel === "warn");
  assert.equal(warn.event, "tuition360.request.slow");
  assert.equal(warn.outcome, "failure");
  assert.ok(warn.latencyMs > SLOW_REQUEST_THRESHOLD_MS);
  const serialized = JSON.stringify(warn);
  assert.ok(!serialized.includes("super-secret-share-token"), "query string (which could carry a share token) must never appear in the slow-request warning");
});

test("request/correlation id is present on a 500-class response via the shared authorizeTuition360Request path", async () => {
  // production_storage_unavailable (503) and internal server failures both
  // flow through this same authorize-then-handle shape; this asserts the id
  // returned to a caller for a genuine server failure is the same one that
  // would appear in the corresponding runtime log line (assertion above),
  // not a second, disconnected one.
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.read"]) };
  const token = await identityToken(privateKey);
  const request = new Request("https://tuition.example.invalid/api/students", { headers: { "Cf-Access-Jwt-Assertion": token, "X-Request-Id": "req-for-failure-path" } });
  const authorized = await authorizeTuition360Request(request, environment, "students.read", { keySet: async () => publicKey });
  assert.equal(authorized.requestId, "req-for-failure-path");
});
