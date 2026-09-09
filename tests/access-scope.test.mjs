import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleT1Request } from "../worker/t1-api.ts";
import { handleLessonRequest } from "../worker/lesson-api.ts";
import { handleTakeHomeNoteRequest } from "../worker/take-home-note-api.ts";
import { handleReviewRequest } from "../worker/review-api.ts";

// Seed fixtures used throughout (see app/data/seed.ts):
//   TAN (STF-tan) owns STU-0001, STU-0002, STU-0003, STU-0005
//     -> ENR-j-1/2/3 (STU-0001), ENR-m-1 (STU-0002), ENR-r-1 (STU-0005)
//     -> lesson ENR-j-2-LES-06 (completed), ENR-j-2-LES-07 (current)
//     -> review REV-j-e2-mid, report RPV-j-mid-v2
//   LIM (STF-lim) owns STU-0004
//     -> ENR-k-1, ENR-k-2
//     -> lesson ENR-k-1-LES-01 (completed), ENR-k-2-LES-01 (current)
//     -> review REV-k-e1-final, report RPV-k-comp-v1

const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
  "0013_take_home_notes.sql",
];

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

async function identityToken(privateKey, email) {
  return new SignJWT({ email })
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

/** A repository-facing D1EduTrackRepository built directly against a scope, for
 * fast, precise assertions on the scoping logic itself (no HTTP/JWT layer). */
async function seededDatabase() {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  const repository = new D1EduTrackRepository(d1(database), FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  return database;
}

function repositoryFor(database, scope) {
  return new D1EduTrackRepository(d1(database), scope);
}

const TAN_SCOPE = { kind: "teacher", staffId: "STF-tan" };
const LIM_SCOPE = { kind: "teacher", staffId: "STF-lim" };

// ---------------------------------------------------------------------
// Repository-level scoping: bulk reads
// ---------------------------------------------------------------------

test("CENTRE_ADMIN (full scope) bulk reads see every student regardless of assigned teacher", async () => {
  const database = await seededDatabase();
  const repository = repositoryFor(database, FULL_ACCESS_SCOPE);
  const students = (await repository.readResource("students")).payload.students.map((item) => item.id).sort();
  assert.deepEqual(students, ["STU-0001", "STU-0002", "STU-0003", "STU-0004", "STU-0005", "STU-0006"]);
  const enrolments = (await repository.readResource("enrolments")).payload.enrolments.map((item) => item.id).sort();
  assert.ok(enrolments.includes("ENR-j-1") && enrolments.includes("ENR-k-1"), "sees both teachers' enrolments");
});

test("a TEACHER's bulk reads are limited to their own students across every resource", async () => {
  const database = await seededDatabase();
  const tan = repositoryFor(database, TAN_SCOPE);
  const lim = repositoryFor(database, LIM_SCOPE);

  const tanStudents = (await tan.readResource("students")).payload.students.map((item) => item.id).sort();
  assert.deepEqual(tanStudents, ["STU-0001", "STU-0002", "STU-0003", "STU-0005"]);
  const limStudents = (await lim.readResource("students")).payload.students.map((item) => item.id).sort();
  assert.deepEqual(limStudents, ["STU-0004", "STU-0006"]);

  const tanEnrolments = (await tan.readResource("enrolments")).payload.enrolments.map((item) => item.id).sort();
  assert.deepEqual(tanEnrolments, ["ENR-j-1", "ENR-j-2", "ENR-j-3", "ENR-m-1", "ENR-r-1"]);
  const limEnrolments = (await lim.readResource("enrolments")).payload.enrolments.map((item) => item.id).sort();
  assert.deepEqual(limEnrolments, ["ENR-k-1", "ENR-k-2"]);

  const tanLessons = (await tan.readResource("lessons")).payload.lessonSessions.map((item) => item.enrolmentId);
  assert.ok(tanLessons.length > 0 && tanLessons.every((id) => !id.startsWith("ENR-k-")), "never sees another teacher's lesson sessions");
  const limLessons = (await lim.readResource("lessons")).payload.lessonSessions.map((item) => item.enrolmentId);
  assert.ok(limLessons.length > 0 && limLessons.every((id) => id.startsWith("ENR-k-")), "only sees their own lesson sessions");

  const tanReviews = (await tan.readResource("reviews")).payload.reviews.map((item) => item.id).sort();
  assert.ok(tanReviews.includes("REV-j-e2-mid") && !tanReviews.includes("REV-k-e1-final"));
  const limReviews = (await lim.readResource("reviews")).payload.reviews.map((item) => item.id);
  assert.deepEqual(limReviews, ["REV-k-e1-final"]);

  const tanReports = (await tan.readResource("reports")).payload.reportVersions.map((item) => item.id).sort();
  assert.ok(tanReports.includes("RPV-j-mid-v2") && !tanReports.includes("RPV-k-comp-v1"));
  const limReports = (await lim.readResource("reports")).payload.reportVersions.map((item) => item.id).sort();
  assert.ok(limReports.includes("RPV-k-comp-v1") && !limReports.includes("RPV-j-mid-v2"));

  const tanGuardians = (await tan.readResource("students")).payload.guardians;
  assert.ok(!tanGuardians.some((guardian) => guardian.id === "GRD-k"), "does not see another teacher's guardian");
});

test("institution-wide reference data (curricula, staff) is not teacher-scoped", async () => {
  const database = await seededDatabase();
  const tan = repositoryFor(database, TAN_SCOPE);
  const lim = repositoryFor(database, LIM_SCOPE);
  const tanCurricula = (await tan.readResource("curricula")).payload.curriculumVersions.map((item) => item.id).sort();
  const limCurricula = (await lim.readResource("curricula")).payload.curriculumVersions.map((item) => item.id).sort();
  assert.deepEqual(tanCurricula, limCurricula);
  const tanStaff = (await tan.readResource("students")).payload.staffUsers.map((item) => item.id).sort();
  const limStaff = (await lim.readResource("students")).payload.staffUsers.map((item) => item.id).sort();
  assert.deepEqual(tanStaff, limStaff);
  assert.ok(tanStaff.includes("STF-tan") && tanStaff.includes("STF-lim"), "both staff records remain visible for teacher-assignment purposes");
});

// ---------------------------------------------------------------------
// Repository-level scoping: by-ID lookups
// ---------------------------------------------------------------------

test("by-ID lesson/take-home/review/progress lookups independently verify ownership", async () => {
  const database = await seededDatabase();
  const tan = repositoryFor(database, TAN_SCOPE);
  const lim = repositoryFor(database, LIM_SCOPE);

  assert.ok(await tan.getLessonSession("ENR-j-2-LES-06"), "teacher sees their own lesson");
  assert.equal(await tan.getLessonSession("ENR-k-1-LES-01"), null, "teacher cannot fetch another teacher's lesson by id");
  assert.ok(await lim.getLessonSession("ENR-k-1-LES-01"), "the other teacher sees their own lesson");

  assert.equal((await tan.listLessonSessionsForEnrolment("ENR-k-1")).length, 0, "listing another teacher's enrolment's lessons returns nothing");
  assert.ok((await lim.listLessonSessionsForEnrolment("ENR-k-1")).length > 0);

  const tanReview = await tan.getReviewBundle("REV-j-e2-mid");
  assert.ok(tanReview, "teacher sees their own review bundle");
  assert.equal(await tan.getReviewBundle("REV-k-e1-final"), null, "teacher cannot fetch another teacher's review by id");
  assert.ok(await lim.getReviewBundle("REV-k-e1-final"));

  const tanStudentProgress = await tan.loadStudentProgressSnapshot("STU-0001");
  assert.ok(tanStudentProgress.students.some((student) => student.id === "STU-0001"));
  const tanOnLimStudent = await tan.loadStudentProgressSnapshot("STU-0004");
  assert.equal(tanOnLimStudent.students.length, 0, "teacher cannot load another teacher's student progress by id");

  const tanEnrolmentProgress = await tan.loadEnrolmentProgressSnapshot("ENR-j-2");
  assert.ok(tanEnrolmentProgress.enrolments.some((enrolment) => enrolment.id === "ENR-j-2"));
  const tanOnLimEnrolment = await tan.loadEnrolmentProgressSnapshot("ENR-k-1");
  assert.equal(tanOnLimEnrolment.enrolments.length, 0, "teacher cannot load another teacher's enrolment progress by id");

  const tanLessonSnapshot = await tan.loadLessonCommandSnapshot("ENR-j-2");
  assert.ok(tanLessonSnapshot.enrolments.some((enrolment) => enrolment.id === "ENR-j-2"));
  const tanOnLimLessonSnapshot = await tan.loadLessonCommandSnapshot("ENR-k-1");
  assert.equal(tanOnLimLessonSnapshot.enrolments.length, 0, "teacher cannot open another teacher's enrolment for a lesson command");

  const tanTakeHomeSnapshot = await tan.loadTakeHomeCommandSnapshot("ENR-j-2-LES-06");
  assert.ok(tanTakeHomeSnapshot.lessonSessions.some((lesson) => lesson.id === "ENR-j-2-LES-06"));
  const tanOnLimTakeHomeSnapshot = await tan.loadTakeHomeCommandSnapshot("ENR-k-1-LES-01");
  assert.equal(tanOnLimTakeHomeSnapshot.lessonSessions.length, 0, "teacher cannot open another teacher's lesson for a take-home command");
});

// ---------------------------------------------------------------------
// End-to-end: HTTP handlers, real JWT auth, real D1 scoping
// ---------------------------------------------------------------------

function authDatabase(permissions, role, userId, email) {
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
  for (const [userId, staffId] of [["user-tan", "STF-tan"], ["user-lim", "STF-lim"], ["user-admin", "STF-sarah"]]) {
    database.prepare("INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)").run(userId, staffId, "2026-01-01T00:00:00.000Z");
  }
  return { database, applicationD1 };
}

function compositeDatabase(application, permissions, role, userId, email) {
  const authorization = authDatabase(permissions, role, userId, email);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") || sql.includes("audit_events") ? application.applicationD1.prepare(sql) : authorization.prepare(sql);
    },
    batch: application.applicationD1.batch,
  };
}

async function requestFor(privateKey, email, method, path, body) {
  const token = await identityToken(privateKey, email);
  return new Request(`https://tuition.example.invalid${path}`, {
    method,
    headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("a teacher's GET /api/students excludes another teacher's roster, over HTTP", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.read"], "TEACHER", "user-tan", "tan@example.invalid") };
  const response = await handleT1Request(await requestFor(privateKey, "tan@example.invalid", "GET", "/api/students"), environment, options);
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json().catch(() => null)));
  const body = await response.json();
  const ids = body.payload.students.map((item) => item.id).sort();
  assert.deepEqual(ids, ["STU-0001", "STU-0002", "STU-0003", "STU-0005"]);
  assert.ok(!ids.includes("STU-0004"), "another teacher's student is never returned");
});

test("a teacher can complete their own student's lesson, but not another teacher's, over HTTP", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["lessons.manage"], "TEACHER", "user-tan", "tan@example.invalid") };
  const completion = { lesson: { activitiesConducted: ["Practised target words"], teacherObservations: "Good engagement", resultSummary: "On track" } };

  const own = await handleLessonRequest(
    await requestFor(privateKey, "tan@example.invalid", "POST", "/api/lessons/ENR-j-2-LES-07/complete", { ...completion, expectedRevisions: { lessons: 1, enrolments: 1 } }),
    environment,
    ["ENR-j-2-LES-07", "complete"],
    options,
  );
  assert.equal(own.status, 200, JSON.stringify(await own.clone().json().catch(() => null)));

  const other = await handleLessonRequest(
    await requestFor(privateKey, "tan@example.invalid", "POST", "/api/lessons/ENR-k-2-LES-01/complete", { ...completion, expectedRevisions: { lessons: 2, enrolments: 1 } }),
    environment,
    ["ENR-k-2-LES-01", "complete"],
    options,
  );
  assert.equal(other.status, 400, "a lesson session belonging to another teacher's student must not be reachable");
  assert.equal(application.database.prepare("SELECT status FROM tuition360_lesson_sessions WHERE id = ?").get("ENR-k-2-LES-01").status, "current", "the other teacher's lesson is untouched");
});

test("a teacher can add a take-home note for their own student, but not another teacher's", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["take_home_notes.manage"], "TEACHER", "user-tan", "tan@example.invalid") };

  const own = await handleTakeHomeNoteRequest(
    await requestFor(privateKey, "tan@example.invalid", "POST", "/api/take-home-notes", { note: { lessonSessionId: "ENR-j-2-LES-06", note: "Read the words aloud." }, expectedRevision: 0 }),
    environment,
    [],
    options,
  );
  assert.equal(own.status, 200, JSON.stringify(await own.clone().json().catch(() => null)));

  const other = await handleTakeHomeNoteRequest(
    await requestFor(privateKey, "tan@example.invalid", "POST", "/api/take-home-notes", { note: { lessonSessionId: "ENR-k-1-LES-01", note: "Not yours to note." }, expectedRevision: 0 }),
    environment,
    [],
    options,
  );
  assert.equal(other.status, 400, "a lesson session belonging to another teacher's student must not be reachable");
  assert.equal(application.database.prepare("SELECT count(*) AS count FROM tuition360_take_home_notes WHERE lesson_session_id = ?").get("ENR-k-1-LES-01").count, 0);
});

test("a teacher can update their own student's review, but not another teacher's", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["reviews.manage"], "TEACHER", "user-tan", "tan@example.invalid") };

  const started = await handleReviewRequest(
    await requestFor(privateKey, "tan@example.invalid", "POST", "/api/reviews/REV-j-e2-mid/start", { revision: 1, expectedRevisions: { reviews: 1 } }),
    environment,
    ["REV-j-e2-mid", "start"],
    options,
  );
  assert.equal(started.status, 200, JSON.stringify(await started.clone().json().catch(() => null)));

  const patch = { review: { scores: ["70", "70", "70", "70"], observations: "Progressing well", outcome: null, recommendation: null }, revision: 2, expectedRevisions: { reviews: 2 } };
  const own = await handleReviewRequest(
    await requestFor(privateKey, "tan@example.invalid", "PATCH", "/api/reviews/REV-j-e2-mid", patch),
    environment,
    ["REV-j-e2-mid"],
    options,
  );
  assert.equal(own.status, 200, JSON.stringify(await own.clone().json().catch(() => null)));

  const other = await handleReviewRequest(
    await requestFor(privateKey, "tan@example.invalid", "PATCH", "/api/reviews/REV-k-e1-final", { ...patch, revision: 2, expectedRevisions: { reviews: 1 } }),
    environment,
    ["REV-k-e1-final"],
    options,
  );
  assert.equal(other.status, 404, "another teacher's review must not be reachable by id");
});

test("a TEACHER cannot reassign a student's assignedTeacherId; CENTRE_ADMIN can, over HTTP", async () => {
  const application = await endToEndApplication();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const reassignment = { student: { assignedTeacherId: "STF-lim" }, expectedRevision: 1 };

  const teacherEnvironment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.read", "students.manage"], "TEACHER", "user-tan", "tan@example.invalid") };
  const denied = await handleT1Request(
    await requestFor(privateKey, "tan@example.invalid", "PATCH", "/api/students/STU-0001", reassignment),
    teacherEnvironment,
    options,
  );
  assert.equal(denied.status, 403, JSON.stringify(await denied.clone().json().catch(() => null)));
  assert.deepEqual(await denied.json(), { error: "permission_denied" });
  assert.match(
    application.database.prepare("SELECT payload FROM tuition360_students WHERE id = ?").get("STU-0001").payload,
    /"assignedTeacherId":"STF-tan"/,
    "a TEACHER's rejected reassignment attempt leaves the roster untouched",
  );

  const adminEnvironment = { ...baseEnvironment, DB: compositeDatabase(application, ["students.read", "students.manage", "administration.manage"], "CENTRE_ADMIN", "user-admin", "admin@example.invalid") };
  const allowed = await handleT1Request(
    await requestFor(privateKey, "admin@example.invalid", "PATCH", "/api/students/STU-0001", reassignment),
    adminEnvironment,
    options,
  );
  assert.equal(allowed.status, 200, JSON.stringify(await allowed.clone().json().catch(() => null)));
  assert.match(
    application.database.prepare("SELECT payload FROM tuition360_students WHERE id = ?").get("STU-0001").payload,
    /"assignedTeacherId":"STF-lim"/,
    "CENTRE_ADMIN's reassignment is persisted",
  );
});

test("CENTRE_ADMIN (full scope) can write to any teacher's student, unlike a TEACHER-scoped caller (unchanged behaviour)", async () => {
  // Both of LIM's enrolments (ENR-k-1 completed, ENR-k-2 not yet started) are outside
  // the lesson/review delivery flow's writable states in this seed snapshot, so a
  // plain student-record edit -- always writable -- is used to demonstrate full
  // cross-teacher write access without fighting unrelated lifecycle preconditions.
  const database = await seededDatabase();
  const fullRepository = repositoryFor(database, FULL_ACCESS_SCOPE);
  const tanRepository = repositoryFor(database, TAN_SCOPE);

  const beforeFull = await fullRepository.readResource("students");
  const localAsAdmin = new EduTrackRepository(new MemoryStorageAdapter(await fullRepository.load()));
  new EduTrackService(localAsAdmin, "STF-sarah").updateStudent("STU-0004", { notes: "Reviewed by administration" });
  const adminRevision = await fullRepository.replaceResource(extractTuition360Resource(localAsAdmin.getSnapshot(), "students"), beforeFull.revision);
  assert.equal(adminRevision, beforeFull.revision + 1, "CENTRE_ADMIN can write to a student assigned to a different teacher");
  assert.match(database.prepare("SELECT payload FROM tuition360_students WHERE id = ?").get("STU-0004").payload, /Reviewed by administration/);

  const localAsTeacher = new EduTrackRepository(new MemoryStorageAdapter(await tanRepository.load()));
  assert.throws(
    () => new EduTrackService(localAsTeacher, "STF-tan").updateStudent("STU-0004", { notes: "Should never apply" }),
    /Unknown student/,
    "a TEACHER-scoped caller cannot even name another teacher's student, let alone write to it",
  );
  assert.doesNotMatch(database.prepare("SELECT payload FROM tuition360_students WHERE id = ?").get("STU-0004").payload, /Should never apply/);
});
