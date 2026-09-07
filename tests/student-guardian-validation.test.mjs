import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { studentMutationValidationError, STUDENT_MUTATION_LIMITS } from "../app/lib/domain/student-validation.ts";
import { guardianMutationValidationError, GUARDIAN_MUTATION_LIMITS } from "../app/lib/domain/guardian-validation.ts";
import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleT1Request } from "../worker/t1-api.ts";

// ---------------------------------------------------------------------
// Validator unit tests
// ---------------------------------------------------------------------

test("studentMutationValidationError rejects fields over their length limit", () => {
  const valid = { name: "Jules Arden", schoolLevel: "Primary 1", notes: "Responds well to visual prompts." };
  assert.equal(studentMutationValidationError(valid), null);
  assert.match(
    studentMutationValidationError({ ...valid, name: "x".repeat(STUDENT_MUTATION_LIMITS.maxNameLength + 1) }),
    /name/i,
  );
  assert.match(
    studentMutationValidationError({ ...valid, schoolLevel: "x".repeat(STUDENT_MUTATION_LIMITS.maxSchoolLevelLength + 1) }),
    /school level/i,
  );
  assert.match(
    studentMutationValidationError({ ...valid, notes: "x".repeat(STUDENT_MUTATION_LIMITS.maxNotesLength + 1) }),
    /notes/i,
  );
  assert.equal(studentMutationValidationError({ ...valid, name: "x".repeat(STUDENT_MUTATION_LIMITS.maxNameLength) }), null, "exactly at the limit is accepted");
});

test("guardianMutationValidationError rejects over-length fields and malformed email/phone", () => {
  const valid = { name: "Priya Arden", relationship: "Mother", email: "priya@example.com", phone: "+65 9123 4567" };
  assert.equal(guardianMutationValidationError(valid), null);
  assert.match(
    guardianMutationValidationError({ ...valid, name: "x".repeat(GUARDIAN_MUTATION_LIMITS.maxNameLength + 1) }),
    /name/i,
  );
  assert.match(
    guardianMutationValidationError({ ...valid, relationship: "x".repeat(GUARDIAN_MUTATION_LIMITS.maxRelationshipLength + 1) }),
    /relationship/i,
  );
  assert.match(
    guardianMutationValidationError({ ...valid, email: `${"x".repeat(GUARDIAN_MUTATION_LIMITS.maxEmailLength)}@example.com` }),
    /email/i,
  );
  assert.match(guardianMutationValidationError({ ...valid, email: "not-an-email" }), /valid email/i);
  assert.match(guardianMutationValidationError({ ...valid, email: "missing-at-sign.example.com" }), /valid email/i);
  assert.match(
    guardianMutationValidationError({ ...valid, phone: "1".repeat(GUARDIAN_MUTATION_LIMITS.maxPhoneLength + 1) }),
    /phone/i,
  );
  assert.match(guardianMutationValidationError({ ...valid, phone: "not-a-phone-number" }), /valid phone/i);
  assert.match(guardianMutationValidationError({ ...valid, phone: "123" }), /valid phone/i, "too few digits to be a real number");
  assert.equal(guardianMutationValidationError({ ...valid, email: "", phone: "" }), null, "empty email/phone remain allowed (phone-only or email-only contact)");
});

// ---------------------------------------------------------------------
// HTTP-level tests: worker/t1-api.ts rejects bad input with a clean 400,
// and still accepts everything it accepted before.
// ---------------------------------------------------------------------

const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
];

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

async function identityToken(privateKey) {
  return new SignJWT({ email: "tan@example.invalid" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://access.example.invalid")
    .setAudience("tuition360-test-audience")
    .setIssuedAt(1700000000)
    .setExpirationTime(4102444800)
    .sign(privateKey);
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

function authDatabase(permissions) {
  return {
    prepare(sql) {
      const execute = (values) => ({
        async first() {
          if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
          if (sql.includes("FROM users")) return { id: "user-tan", email: "tan@example.invalid", display_name: "Teacher", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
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

async function endToEndApplication() {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  const applicationD1 = d1(database);
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  database.prepare("INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)").run("user-tan", "STF-tan", "2026-01-01T00:00:00.000Z");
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

async function requestFor(privateKey, method, path, body) {
  const token = await identityToken(privateKey);
  return new Request(`https://tuition.example.invalid${path}`, {
    method,
    headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("POST /api/students rejects an over-length name and still accepts a valid student", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.manage"]) };

  const tooLong = await handleT1Request(
    await requestFor(privateKey, "POST", "/api/students", {
      student: { name: "x".repeat(STUDENT_MUTATION_LIMITS.maxNameLength + 1), dateOfBirth: "2019-01-01", schoolLevel: "Primary 1", assignedTeacherId: "STF-tan", notes: "" },
      expectedRevision: 1,
    }),
    environment,
    options,
  );
  assert.equal(tooLong.status, 400);
  assert.deepEqual(await tooLong.json(), { error: "invalid_student_request" });

  const valid = await handleT1Request(
    await requestFor(privateKey, "POST", "/api/students", {
      student: { name: "New Student", dateOfBirth: "2019-01-01", schoolLevel: "Primary 1", assignedTeacherId: "STF-tan", notes: "" },
      expectedRevision: 1,
    }),
    environment,
    options,
  );
  assert.equal(valid.status, 200, JSON.stringify(await valid.clone().json().catch(() => null)));
});

test("PATCH /api/students/:id rejects an over-length school level on an otherwise valid partial update", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.manage"]) };

  const tooLong = await handleT1Request(
    await requestFor(privateKey, "PATCH", "/api/students/STU-0001", {
      student: { schoolLevel: "x".repeat(STUDENT_MUTATION_LIMITS.maxSchoolLevelLength + 1) },
      expectedRevision: 1,
    }),
    environment,
    options,
  );
  assert.equal(tooLong.status, 400);
  assert.deepEqual(await tooLong.json(), { error: "invalid_student_request" });

  const valid = await handleT1Request(
    await requestFor(privateKey, "PATCH", "/api/students/STU-0001", { student: { notes: "Updated notes" }, expectedRevision: 1 }),
    environment,
    options,
  );
  assert.equal(valid.status, 200, JSON.stringify(await valid.clone().json().catch(() => null)));
});

test("adding a guardian rejects a malformed email or phone, and still accepts valid contact details", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.manage"]) };

  const badEmail = await handleT1Request(
    await requestFor(privateKey, "POST", "/api/students/STU-0001", {
      guardian: { name: "New Guardian", relationship: "Father", email: "not-an-email", phone: "+65 9123 4567", isPrimary: false },
      expectedRevision: 1,
    }),
    environment,
    options,
  );
  assert.equal(badEmail.status, 400);
  assert.deepEqual(await badEmail.json(), { error: "invalid_guardian_request" });

  const badPhone = await handleT1Request(
    await requestFor(privateKey, "POST", "/api/students/STU-0001", {
      guardian: { name: "New Guardian", relationship: "Father", email: "father@example.com", phone: "abc", isPrimary: false },
      expectedRevision: 1,
    }),
    environment,
    options,
  );
  assert.equal(badPhone.status, 400);
  assert.deepEqual(await badPhone.json(), { error: "invalid_guardian_request" });

  const valid = await handleT1Request(
    await requestFor(privateKey, "POST", "/api/students/STU-0001", {
      guardian: { name: "New Guardian", relationship: "Father", email: "father@example.com", phone: "+65 9123 4567", isPrimary: false },
      expectedRevision: 1,
    }),
    environment,
    options,
  );
  assert.equal(valid.status, 200, JSON.stringify(await valid.clone().json().catch(() => null)));
});

test("updating a guardian rejects an over-length relationship on an otherwise valid partial update", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.manage"]) };

  const tooLong = await handleT1Request(
    await requestFor(privateKey, "PATCH", "/api/students/STU-0001/guardians/GRD-j", {
      guardian: { relationship: "x".repeat(GUARDIAN_MUTATION_LIMITS.maxRelationshipLength + 1) },
      expectedRevision: 1,
    }),
    environment,
    options,
  );
  assert.equal(tooLong.status, 400);
  assert.deepEqual(await tooLong.json(), { error: "invalid_guardian_request" });

  const valid = await handleT1Request(
    await requestFor(privateKey, "PATCH", "/api/students/STU-0001/guardians/GRD-j", { guardian: { phone: "+65 8888 1234" }, expectedRevision: 1 }),
    environment,
    options,
  );
  assert.equal(valid.status, 200, JSON.stringify(await valid.clone().json().catch(() => null)));
});

// ---------------------------------------------------------------------
// DB-level backstop: migration 0011's CHECK constraints
// ---------------------------------------------------------------------

test("migration 0011 CHECK constraints reject over-length student and guardian fields at the database layer", async () => {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  database.prepare("INSERT INTO tuition360_schools (id, payload, updated_at) VALUES (?, ?, ?)").run("SCH-1", "{}", "2026-01-01T00:00:00.000Z");
  database.prepare("INSERT INTO tuition360_staff_users (id, school_id, status, payload, updated_at) VALUES (?, ?, ?, ?, ?)").run("STF-1", "SCH-1", "active", "{}", "2026-01-01T00:00:00.000Z");

  assert.throws(
    () => database.prepare("INSERT INTO tuition360_students (id, school_id, teacher_id, status, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      "STU-bad", "SCH-1", "STF-1", "active",
      JSON.stringify({ id: "STU-bad", name: "x".repeat(200), schoolLevel: "P1", notes: "" }),
      "2026-01-01T00:00:00.000Z",
    ),
    /CHECK constraint failed/,
  );
  database.prepare("INSERT INTO tuition360_students (id, school_id, teacher_id, status, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    "STU-ok", "SCH-1", "STF-1", "active",
    JSON.stringify({ id: "STU-ok", name: "Valid Name", schoolLevel: "P1", notes: "" }),
    "2026-01-01T00:00:00.000Z",
  );

  assert.throws(
    () => database.prepare("INSERT INTO tuition360_guardians (id, status, payload, updated_at) VALUES (?, ?, ?, ?)").run(
      "GRD-bad", "active",
      JSON.stringify({ id: "GRD-bad", name: "G", relationship: "y".repeat(150), email: "", phone: "" }),
      "2026-01-01T00:00:00.000Z",
    ),
    /CHECK constraint failed/,
  );
  database.prepare("INSERT INTO tuition360_guardians (id, status, payload, updated_at) VALUES (?, ?, ?, ?)").run(
    "GRD-ok", "active",
    JSON.stringify({ id: "GRD-ok", name: "G", relationship: "Mother", email: "g@example.com", phone: "+65 9123 4567" }),
    "2026-01-01T00:00:00.000Z",
  );
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
});
