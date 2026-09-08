import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleLessonRequest } from "../worker/lesson-api.ts";
import { handleNextCurriculumRequest } from "../worker/next-curriculum-api.ts";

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
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  database.prepare(
    "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
  ).run("user-1", "STF-tan", "2026-01-01T00:00:00.000Z");
  database.prepare("INSERT INTO audit_events (id, actor_user_id, actor_label, actor_email, action, category, source, outcome, target_type, target_id, target_label, before_state, after_state, metadata, request_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run("AUDIT-seed-j", "user-1", "Teacher", "teacher@example.invalid", "REVIEW_COMPLETED", "review", "seed", "success", "enrolment", "ENR-j-1", "Foundation Communication Programme", null, null, JSON.stringify({ enrolmentId: "ENR-j-1" }), "request-seed-j", "2026-07-22T10:05:00.000Z");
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

const allPermissions = ["enrolments.manage", "reviews.read", "curricula.read", "lessons.manage"];

test("T7 API enforces permissions, exact provenance, and exact target version", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, allPermissions) };
  const body = { studentId: "STU-0001", sourceReviewId: "REV-j-e1-final", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", expectedRevisions: { enrolments: 1, reviews: 1 } };
  const created = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", body), environment, ["ENR-j-1", "next"], options);
  assert.equal(created?.status, 200);
  const createdJson = await created?.json();
  const next = createdJson.responses[0].patch.enrolments[0];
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

test("T7 production-shaped D1 continuation starts the next lesson delivery", async () => {
  const application = await applicationDatabase();
  const repository = new D1EduTrackRepository(application.applicationD1, FULL_ACCESS_SCOPE);
  const before = await repository.load();
  const historical = {
    enrolment: before.enrolments.find((item) => item.id === "ENR-j-1"),
    lessons: before.lessonSessions.filter((item) => item.enrolmentId === "ENR-j-1"),
    takeHomeNotes: before.takeHomeNotes.filter((item) => item.enrolmentId === "ENR-j-1"),
    review: before.reviews.find((item) => item.id === "REV-j-e1-final"),
    curriculumVersion: before.curriculumVersions.find((item) => item.id === "CV-fcp-a-v3"),
    reports: before.reportVersions.filter((item) => item.enrolmentId === "ENR-j-1"),
    shares: before.reportShares.filter((item) => item.studentId === "STU-0001"),
    screenings: before.assessmentSessions.filter((item) => item.studentId === "STU-0001"),
    activities: before.activityRecords.filter((item) => item.studentId === "STU-0001"),
    audits: application.database.prepare("SELECT * FROM audit_events ORDER BY id").all(),
  };
  assert.ok(historical.enrolment);
  assert.ok(historical.review);
  assert.ok(historical.curriculumVersion);

  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, allPermissions) };
  const body = {
    studentId: "STU-0001",
    sourceReviewId: "REV-j-e1-final",
    curriculumId: "CUR-acp-c",
    curriculumVersionId: "CV-acp-c-v1",
    expectedRevisions: { enrolments: 1, reviews: 1 },
  };
  const created = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", body), environment, ["ENR-j-1", "next"], options);
  assert.equal(created?.status, 200);
  const createdJson = await created?.json();
  const next = createdJson.responses[0].patch.enrolments[0];
  const snapshot = await repository.loadLessonCommandSnapshot(next.id);
  assert.equal(snapshot.enrolments[0]?.previousEnrolmentId, "ENR-j-1");
  assert.equal(snapshot.enrolments[0]?.sourceReviewId, "REV-j-e1-final");
  assert.equal(snapshot.enrolments[0]?.curriculumVersionId, "CV-acp-c-v1");
  assert.equal(snapshot.activityRecords.filter((item) => item.type === "next_curriculum_enrolment_created").length, 1);

  const start = await handleLessonRequest(
    await request(privateKey, "/api/lessons/start", {
      enrolmentId: next.id,
      expectedRevisions: { lessons: 1, enrolments: 2 },
    }),
    environment,
    ["start"],
    options,
  );
  assert.equal(start?.status, 200);
  const afterStart = await repository.load();
  const targetVersion = afterStart.curriculumVersions.find((item) => item.id === "CV-acp-c-v1");
  assert.ok(targetVersion);
  const started = afterStart.enrolments.find((item) => item.id === next.id);
  assert.equal(started?.status, "in_progress");
  assert.equal(started?.curriculumVersionId, targetVersion.id);
  assert.equal(afterStart.lessonSessions.filter((item) => item.enrolmentId === next.id).length, targetVersion.lessonTemplateIds.length);
  assert.equal(afterStart.activityRecords.filter((item) => item.type === "next_curriculum_enrolment_created" && item.entityId === next.id).length, 1);
  assert.deepEqual(afterStart.enrolments.find((item) => item.id === "ENR-j-1"), historical.enrolment);
  assert.deepEqual(afterStart.curriculumVersions.find((item) => item.id === "CV-fcp-a-v3"), historical.curriculumVersion);
  assert.deepEqual(afterStart.lessonSessions.filter((item) => item.enrolmentId === "ENR-j-1"), historical.lessons);
  assert.deepEqual(afterStart.takeHomeNotes.filter((item) => item.enrolmentId === "ENR-j-1"), historical.takeHomeNotes);
  assert.deepEqual(afterStart.reviews.find((item) => item.id === "REV-j-e1-final"), historical.review);
  assert.deepEqual(afterStart.reportVersions.filter((item) => item.enrolmentId === "ENR-j-1"), historical.reports);
  assert.deepEqual(afterStart.reportShares.filter((item) => item.studentId === "STU-0001"), historical.shares);
  assert.deepEqual(afterStart.assessmentSessions.filter((item) => item.studentId === "STU-0001"), historical.screenings);
  assert.deepEqual(afterStart.activityRecords.filter((item) => item.studentId === "STU-0001" && item.entityId !== next.id), historical.activities);

  const activityCount = application.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count;
  const auditCount = application.database.prepare("SELECT count(*) AS count FROM audit_events").get().count;
  const repeatedNext = await handleNextCurriculumRequest(await request(privateKey, "/api/enrolments/ENR-j-1/next", body), environment, ["ENR-j-1", "next"], options);
  assert.equal(repeatedNext?.status, 200);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_enrolments WHERE previous_enrolment_id = ?").get("ENR-j-1").count, 1);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count, activityCount);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM audit_events").get().count, auditCount);

  const repeatedStart = await handleLessonRequest(
    await request(privateKey, "/api/lessons/start", {
      enrolmentId: next.id,
      expectedRevisions: {
        lessons: await repository.readResource("lessons").then((resource) => resource.revision),
        enrolments: await repository.readResource("enrolments").then((resource) => resource.revision),
      },
    }),
    environment,
    ["start"],
    options,
  );
  assert.equal(repeatedStart?.status, 200);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ?").get(next.id).count, targetVersion.lessonTemplateIds.length);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_activity_records").get().count, activityCount);
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM audit_events").get().count, auditCount);
  assert.deepEqual(application.database.prepare("SELECT * FROM audit_events WHERE target_id <> ? ORDER BY id").all(next.id), historical.audits);
});
