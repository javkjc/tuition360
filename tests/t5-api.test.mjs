import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { handleProgressRequest, PROGRESS_READ_PERMISSIONS } from "../worker/progress-api.ts";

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
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
              if (sql.includes("FROM users")) return { id: "user-1", email: "teacher@example.invalid", display_name: "Teacher", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
              if (sql.includes("FROM tuition360_staff_identities")) return { staff_id: "STF-tan" };
              return null;
            },
            async all() {
              if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "TEACHER", name: "Teacher", description: null, is_system: 0, manifest_key: "TEACHER", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
              if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

function progressDatabase(permissions) {
  const seed = buildSeedDatabase();
  const rows = (items) => items.map((item) => ({ id: item.id, payload: JSON.stringify(item) }));
  const byIds = (items, ids) => rows(items.filter((item) => ids.includes(item.id)));
  const mutationStatements = [];
  const database = {
    prepare(sql) {
      if (/^\s*(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE)\b/i.test(sql)) mutationStatements.push(sql);
      const execute = (values) => ({
        async first() {
          if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
          if (sql.includes("FROM users")) return { id: "user-1", email: "teacher@example.invalid", display_name: "Teacher", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
          if (sql.includes("FROM tuition360_staff_identities")) return { staff_id: "STF-tan" };
          // These match on the query's own primary table (anchored at the start of the
          // SQL text) rather than a bare substring, because a caller-scoped query embeds
          // a "visible students" subquery that itself references every one of these
          // table names — a plain .includes() would match whichever table happens to be
          // checked first, not the table the outer query is actually reading.
          if (sql.startsWith("SELECT id, payload FROM tuition360_students")) return rows(seed.students.filter((student) => student.id === values[0]))[0] ?? null;
          if (sql.startsWith("SELECT id, payload FROM tuition360_enrolments")) return rows(seed.enrolments.filter((enrolment) => enrolment.id === values[0]))[0] ?? null;
          return null;
        },
        async all() {
          if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "TEACHER", name: "Teacher", description: null, is_system: 0, manifest_key: "TEACHER", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
          if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_students")) return { results: rows(seed.students.filter((student) => student.id === values[0])) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_enrolments")) return { results: rows(seed.enrolments.filter((enrolment) => enrolment.studentId === values[0])) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_curriculum_versions")) return { results: byIds(seed.curriculumVersions, values) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_curriculum_definitions")) return { results: byIds(seed.curriculumDefinitions, values) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_lesson_templates")) return { results: rows(seed.lessonTemplates.filter((template) => values.includes(template.curriculumVersionId))) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_lesson_sessions")) return { results: rows(seed.lessonSessions.filter((lesson) => values.includes(lesson.enrolmentId))) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_take_home_assignments")) return { results: rows(seed.takeHomeAssignments.filter((assignment) => values.includes(assignment.enrolmentId))) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_assessment_sessions")) return { results: rows(seed.assessmentSessions.filter((session) => session.studentId === values[0])) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_reviews")) return { results: rows(seed.reviews.filter((review) => values.includes(review.enrolmentId))) };
          if (sql.startsWith("SELECT id, payload FROM tuition360_activity_records")) return { results: rows(seed.activityRecords.filter((activity) => activity.studentId === values[0])) };
          return { results: [] };
        },
      });
      return { ...execute([]), bind(...values) { return execute(values); } };
    },
  };
  return { ...database, mutationStatements };
}

test("progress read API requires the full underlying read permission set", () => {
  assert.deepEqual(PROGRESS_READ_PERMISSIONS, [
    "students.read",
    "enrolments.read",
    "curricula.read",
    "screenings.read",
    "lessons.read",
    "assignments.read",
    "reviews.read",
  ]);
});

test("progress reads require authentication and never expose a mutation route", async () => {
  const environment = { ...baseEnvironment, DB: authDatabase([...PROGRESS_READ_PERMISSIONS]) };
  const unauthenticated = await handleProgressRequest(
    new Request("https://tuition.example.invalid/api/students/STU-0001/progress"),
    environment,
    "student",
    "STU-0001",
  );
  assert.equal(unauthenticated.status, 401);

  const mutation = await handleProgressRequest(
    new Request("https://tuition.example.invalid/api/students/STU-0001/progress", { method: "POST" }),
    environment,
    "student",
    "STU-0001",
  );
  assert.equal(mutation.status, 405);
  assert.equal(mutation.headers.get("Allow"), "GET");
});

test("progress reads fail closed when any underlying domain permission is missing", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  for (const missingPermission of PROGRESS_READ_PERMISSIONS) {
    const response = await handleProgressRequest(
      new Request("https://tuition.example.invalid/api/students/STU-0001/progress", {
        headers: { "Cf-Access-Jwt-Assertion": token },
      }),
      { ...baseEnvironment, DB: authDatabase(PROGRESS_READ_PERMISSIONS.filter((permission) => permission !== missingPermission)) },
      "student",
      "STU-0001",
      { keySet: async () => publicKey },
    );
    assert.equal(response.status, 403, missingPermission);
    assert.deepEqual(await response.json(), { error: "permission_denied" }, missingPermission);
  }
});

test("missing student and enrolment identifiers return explicit not-found responses", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: authDatabase([...PROGRESS_READ_PERMISSIONS]) };
  const student = await handleProgressRequest(
    new Request("https://tuition.example.invalid/api/students/STU-nope/progress", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    environment,
    "student",
    "STU-nope",
    { keySet: async () => publicKey },
  );
  const enrolment = await handleProgressRequest(
    new Request("https://tuition.example.invalid/api/enrolments/ENR-nope/progress", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    environment,
    "enrolment",
    "ENR-nope",
    { keySet: async () => publicKey },
  );
  assert.equal(student.status, 404);
  assert.deepEqual(await student.json(), { error: "student_not_found" });
  assert.equal(enrolment.status, 404);
  assert.deepEqual(await enrolment.json(), { error: "enrolment_not_found" });
});

test("progress endpoints reject identifiers from the wrong resource or student", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: progressDatabase([...PROGRESS_READ_PERMISSIONS]) };
  const studentAsEnrolment = await handleProgressRequest(
    new Request("https://tuition.example.invalid/api/enrolments/STU-0001/progress", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    environment,
    "enrolment",
    "STU-0001",
    { keySet: async () => publicKey },
  );
  const enrolmentAsStudent = await handleProgressRequest(
    new Request("https://tuition.example.invalid/api/students/ENR-j-1/progress", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    environment,
    "student",
    "ENR-j-1",
    { keySet: async () => publicKey },
  );
  assert.equal(studentAsEnrolment.status, 404);
  assert.equal(enrolmentAsStudent.status, 404);
});

test("authenticated progress read returns only the requested student's projection", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const database = progressDatabase([...PROGRESS_READ_PERMISSIONS]);
  const response = await handleProgressRequest(
    new Request("https://tuition.example.invalid/api/students/STU-0001/progress", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    { ...baseEnvironment, DB: database },
    "student",
    "STU-0001",
    { keySet: async () => publicKey },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.progress.studentId, "STU-0001");
  assert.equal(body.progress.currentEnrolment.lessonsProgress.percent, 50);
  assert.equal(body.progress.historicalEnrolments.length, 1);
  assert.equal(body.progress.recentLessonActivity.length, 1);
  assert.doesNotMatch(JSON.stringify(body), /STU-0002|Mira Sol/);
  assert.deepEqual(database.mutationStatements, []);
});

test("enrolment progress reads return only the requested enrolment and remain read-only", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const database = progressDatabase([...PROGRESS_READ_PERMISSIONS]);
  const response = await handleProgressRequest(
    new Request("https://tuition.example.invalid/api/enrolments/ENR-j-1/progress", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    { ...baseEnvironment, DB: database },
    "enrolment",
    "ENR-j-1",
    { keySet: async () => publicKey },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.progress.enrolment.id, "ENR-j-1");
  assert.equal(body.progress.enrolment.studentId, "STU-0001");
  assert.equal(body.progress.lessons.length, 12);
  assert.ok(body.progress.lessons.every((lesson) => lesson.enrolmentId === "ENR-j-1" && lesson.studentId === "STU-0001"));
  assert.deepEqual(database.mutationStatements, []);
});
