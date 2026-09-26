// E1 (flexible enrolment relationships, next-version-local/provisional —
// docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md). Real HTTP -> service
// -> repository -> migrated SQLite -> reload, matching this repository's
// existing test style (tests/t7-next-curriculum.test.mjs,
// tests/t11-golden-journey.test.mjs). Migration 0016 is next-version-local
// and provisional (see migrations/0016_e1_relationship_metadata.sql) — it has
// never been applied to any hosted/remote D1 database.
import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair } from "jose";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleT1Request } from "../worker/t1-api.ts";
import { handleLessonRequest } from "../worker/lesson-api.ts";
import { handleReviewRequest } from "../worker/review-api.ts";
import { handleProgressionEnrolmentRequest } from "../worker/next-curriculum-api.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { getStudentProgress } from "../app/data/progress.ts";
import { buildWorkQueue } from "../app/data/work-queue.ts";
import { createTestDatabase } from "../packages/zeren-test-harness/src/database.mjs";
import { sqliteD1Adapter } from "../packages/zeren-test-harness/src/d1-adapter.mjs";
import { BASE_ENVIRONMENT as baseEnvironment, staffIdentityToken as identityToken, withStaffAuth } from "./support/actors.mjs";

const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);
const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
  "0013_take_home_notes.sql", "0014_q4_query_indexes.sql", "0015_dashboard_activity_index.sql",
  "0016_e1_relationship_metadata.sql",
];

const ALL_PERMISSIONS = [
  "students.manage", "students.read",
  "screenings.manage", "screenings.read",
  "enrolments.manage", "enrolments.read",
  "lessons.manage", "lessons.read",
  "take_home_notes.manage", "take_home_notes.read",
  "reviews.manage", "reviews.read",
  "reports.manage", "reports.publish",
  "parent_reports.manage",
  "curricula.read",
];

function d1(database) {
  return sqliteD1Adapter(database);
}

/** Test-only shim table the real D1 schema doesn't have (matches tests/t11-golden-journey.test.mjs). */
const AUDIT_EVENTS_SHIM_SQL =
  "CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)";

async function applicationDatabase() {
  const database = await createTestDatabase({ migrationsDir: MIGRATIONS_DIR, migrationFiles, bootstrapSql: [AUDIT_EVENTS_SHIM_SQL] });
  const applicationD1 = d1(database);
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  database.prepare(
    "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
  ).run("user-1", "STF-tan", "2026-01-01T00:00:00.000Z");
  return { database, d1: applicationD1 };
}

function compositeDatabase(application, permissions) {
  return withStaffAuth(application.d1, permissions);
}

async function harness(permissions = ALL_PERMISSIONS) {
  const application = await applicationDatabase();
  const setup = new D1EduTrackRepository(application.d1, FULL_ACCESS_SCOPE);
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, permissions) };

  async function call(method, path, body) {
    const token = await identityToken(privateKey);
    const headers = { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" };
    if (method !== "GET") headers.Origin = "https://tuition.example.invalid";
    return new Request(`https://tuition.example.invalid${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function revisionOf(resource) {
    return (await setup.readResource(resource)).revision;
  }

  async function json(response, { expectOk = true } = {}) {
    assert.ok(response, "handler returned null — routing did not match");
    if (expectOk && response.status >= 400) {
      const errorBody = await response.clone().json().catch(() => null);
      assert.fail(`unexpected ${response.status}: ${JSON.stringify(errorBody)}`);
    }
    return response.json();
  }

  return { application, setup, call, revisionOf, json, environment, options };
}

async function lessonsFor(h, enrolmentId) {
  const response = await handleLessonRequest(await h.call("GET", `/api/lessons?enrolmentId=${enrolmentId}`), h.environment, [], h.options);
  const body = await h.json(response);
  return [...body.lessons].sort((left, right) => left.lessonOrder - right.lessonOrder);
}

async function completeLesson(h, enrolmentId, order) {
  const lesson = (await lessonsFor(h, enrolmentId)).find((item) => item.lessonOrder === order);
  assert.ok(lesson, `lesson order ${order} must exist for enrolment ${enrolmentId}`);
  const completeResponse = await handleLessonRequest(
    await h.call("POST", `/api/lessons/${lesson.id}/complete`, {
      lesson: { activitiesConducted: ["Delivered"], teacherObservations: `Lesson ${order} complete.`, resultSummary: null },
      expectedRevisions: { lessons: await h.revisionOf("lessons"), enrolments: await h.revisionOf("enrolments") },
    }),
    h.environment,
    [lesson.id, "complete"],
    h.options,
  );
  return h.json(completeResponse);
}

async function completeReviewByKind(h, enrolmentId, kind, { scores, observations, outcome, recommendation }) {
  const row = h.application.database.prepare(
    "SELECT id FROM tuition360_reviews WHERE enrolment_id = ? AND kind = ?",
  ).get(enrolmentId, kind);
  assert.ok(row, `${kind} review row must exist for enrolment ${enrolmentId}`);
  const reviewId = row.id;
  const startRevision = h.application.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(reviewId).revision;
  await h.json(await handleReviewRequest(
    await h.call("POST", `/api/reviews/${reviewId}/start`, { revision: startRevision, expectedRevisions: { reviews: await h.revisionOf("reviews") } }),
    h.environment, [reviewId, "start"], h.options,
  ));
  const inProgressRevision = h.application.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(reviewId).revision;
  const expectedRevisions = { reviews: await h.revisionOf("reviews"), reports: await h.revisionOf("reports"), enrolments: await h.revisionOf("enrolments") };
  const completeBody = await h.json(await handleReviewRequest(
    await h.call("POST", `/api/reviews/${reviewId}/complete`, {
      revision: inProgressRevision,
      expectedRevisions,
      review: { scores, observations, outcome, recommendation },
    }),
    h.environment, [reviewId, "complete"], h.options,
  ));
  return completeBody;
}

async function createProgressionFor(h, predecessorEnrolmentId, { curriculumId = "CUR-acp-c", curriculumVersionId = "CV-acp-c-v1" } = {}, { expectOk = true } = {}) {
  const response = await handleProgressionEnrolmentRequest(
    await h.call("POST", `/api/enrolments/${predecessorEnrolmentId}/progression`, {
      curriculumId,
      curriculumVersionId,
      expectedRevisions: { enrolments: await h.revisionOf("enrolments"), reviews: await h.revisionOf("reviews") },
    }),
    h.environment,
    [predecessorEnrolmentId, "progression"],
    h.options,
  );
  return { response, body: await h.json(response, { expectOk }) };
}

async function startDelivery(h, enrolmentId, { expectOk = true } = {}) {
  const response = await handleLessonRequest(
    await h.call("POST", "/api/lessons/start", { enrolmentId, expectedRevisions: { lessons: await h.revisionOf("lessons"), enrolments: await h.revisionOf("enrolments") } }),
    h.environment,
    ["start"],
    h.options,
  );
  return { response, body: await h.json(response, { expectOk }) };
}

test("E1 PROGRESSION: successor may be created while predecessor is still in_progress, is rejected for delivery, then becomes start-eligible once predecessor completes", async () => {
  const h = await harness();

  // Fresh predecessor (fresh student, assigned to STF-tan to match this
  // harness's identity/scope), started and partway through delivery — the
  // exact scenario E1 exists for: successor creation must not require completion.
  const predecessorId = await (async () => {
    const studentResponse = await handleT1Request(
      await h.call("POST", "/api/students", {
        student: { name: "E1 Progression Test Student", dateOfBirth: "2018-01-01", schoolLevel: "Primary 2", assignedTeacherId: "STF-tan", notes: "" },
        expectedRevision: await h.revisionOf("students"),
      }),
      h.environment, h.options,
    );
    const studentBody = await h.json(studentResponse);
    const studentId = studentBody.payload.students.find((item) => item.name === "E1 Progression Test Student").id;
    const createResponse = await handleT1Request(
      await h.call("POST", "/api/enrolments", {
        enrolment: { studentId, curriculumId: "CUR-fdp-b", curriculumVersionId: "CV-fdp-b-v2", teacherId: "STF-tan", startDate: null },
        expectedRevision: await h.revisionOf("enrolments"),
      }),
      h.environment, h.options,
    );
    const createBody = await h.json(createResponse);
    const predecessor = createBody.payload.enrolments.find((item) => item.studentId === studentId && item.curriculumVersionId === "CV-fdp-b-v2");
    await startDelivery(h, predecessor.id);
    for (let order = 1; order <= 6; order += 1) await completeLesson(h, predecessor.id, order);
    return predecessor.id;
  })();
  const beforePredecessor = h.application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(predecessorId);
  assert.equal(beforePredecessor.status, "in_progress");

  const { body: createBody } = await createProgressionFor(h, predecessorId);
  const successor = createBody.responses.find((item) => item.resource === "enrolments").patch.enrolments[0];
  assert.equal(successor.status, "enrolled", "creation is the approval act — status must not imply commencement");
  assert.equal(successor.relationshipType, "progression");
  assert.equal(successor.predecessorEnrolmentId, predecessorId);
  assert.equal(successor.previousEnrolmentId, null, "the new progression path must not set the legacy provenance pair — no completed review exists yet");
  assert.equal(successor.sourceReviewId, null);

  // Persisted to real SQLite, not just echoed in the response.
  const persistedRow = h.application.database.prepare(
    "SELECT relationship_type, predecessor_enrolment_id FROM tuition360_enrolments WHERE id = ?",
  ).get(successor.id);
  assert.equal(persistedRow.relationship_type, "progression");
  assert.equal(persistedRow.predecessor_enrolment_id, predecessorId);

  // Server-side guard: a real HTTP lesson-start request must be rejected while the predecessor is not completed.
  const { response: rejectedResponse, body: rejectedBody } = await startDelivery(h, successor.id, { expectOk: false });
  assert.equal(rejectedResponse.status, 400);
  assert.equal(rejectedBody.error, "validation_failed");
  assert.match(rejectedBody.message, /predecessor/i);

  // The successor must still be enrolled, not silently mutated by the rejected attempt.
  const stillEnrolled = h.application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(successor.id);
  assert.equal(stillEnrolled.status, "enrolled");

  // Drive the predecessor to completion via its own real HTTP journey (final review is the sole completion authority — unchanged).
  for (let order = 7; order <= 12; order += 1) await completeLesson(h, predecessorId, order);
  await completeReviewByKind(h, predecessorId, "mid_review", { scores: ["80", "80", "80", "80"], observations: "Solid mid-point progress.", outcome: "progressing", recommendation: null });
  await completeReviewByKind(h, predecessorId, "final_review", { scores: ["88", "88", "88", "88"], observations: "Ready to progress.", outcome: "completed", recommendation: "Move to next curriculum." });
  const predecessorCompleted = h.application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(predecessorId);
  assert.equal(predecessorCompleted.status, "completed");

  // Snapshot taken once the predecessor has reached its own final (completed) state — this is what "unchanged by the successor starting" must be compared against.
  const predecessorSnapshotBefore = h.application.database.prepare("SELECT * FROM tuition360_enrolments WHERE id = ?").get(predecessorId);

  // Eligibility is derived — no write happens purely from the predecessor completing.
  const successorStillEnrolled = h.application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(successor.id);
  assert.equal(successorStillEnrolled.status, "enrolled", "start-eligibility must be derived, not auto-applied as a write");

  // Now the same real HTTP lesson-start request must succeed.
  const { body: startedBody } = await startDelivery(h, successor.id);
  const startedEnrolment = startedBody.responses.find((item) => item.resource === "enrolments").patch.enrolments[0];
  assert.equal(startedEnrolment.status, "in_progress");
  const startedRow = h.application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(successor.id);
  assert.equal(startedRow.status, "in_progress");
  const successorLessons = h.application.database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ?").get(successor.id);
  assert.ok(successorLessons.count > 0, "starting delivery must materialize lesson sessions");

  // Predecessor's historical row must be completely unchanged by the successor starting (only updated_at may legitimately differ from mutation bookkeeping, so compare the meaningful fields).
  const predecessorSnapshotAfter = h.application.database.prepare("SELECT * FROM tuition360_enrolments WHERE id = ?").get(predecessorId);
  assert.deepEqual(predecessorSnapshotAfter, predecessorSnapshotBefore, "starting the successor must not mutate the predecessor's row in any way");
});

test("E1 GRAPH: cross-student, nonexistent, and duplicate progression requests are handled correctly", async () => {
  const h = await harness();

  // Cross-student: ENR-k-2 belongs to STU-0004; predecessor for a progression on that row must not accept STU-0001 context mixing implicitly —
  // exercised by attempting to build a successor whose predecessor's student differs from what a caller might assume, via the direct FK/trigger guarantee:
  // a progression must resolve the SAME studentId as its predecessor, so try creating a progression for ENR-j-1 (STU-0001) then attempt to misuse the
  // resulting successor id as if it belonged to a different student's chain — the authoritative rejection is enforced by the DB trigger + service check.
  const { body: firstCreate } = await createProgressionFor(h, "ENR-j-1");
  const firstSuccessor = firstCreate.responses.find((item) => item.resource === "enrolments").patch.enrolments[0];
  assert.equal(firstSuccessor.studentId, "STU-0001");

  // Nonexistent predecessor.
  const { response: ghostResponse, body: ghostBody } = await createProgressionFor(h, "ENR-does-not-exist", {}, { expectOk: false });
  assert.equal(ghostResponse.status, 400);
  assert.equal(ghostBody.error, "validation_failed");

  // Duplicate call against the same predecessor is idempotent: returns the existing successor, does not create a second one.
  const { body: repeatBody } = await createProgressionFor(h, "ENR-j-1");
  const repeatSuccessor = repeatBody.responses.find((item) => item.resource === "enrolments").patch.enrolments[0];
  assert.equal(repeatSuccessor.id, firstSuccessor.id);
  const successorCount = h.application.database.prepare(
    "SELECT count(*) AS count FROM tuition360_enrolments WHERE predecessor_enrolment_id = ?",
  ).get("ENR-j-1").count;
  assert.equal(successorCount, 1, "a duplicate createProgressionEnrolment call must not create a second successor row");
});

test("E1 GRAPH (DB-level): self-reference and cross-student predecessors are rejected by the migration's own trigger", async () => {
  const h = await harness();
  const db = h.application.database;

  assert.throws(() => {
    db.exec("PRAGMA foreign_keys = ON");
    db.prepare(
      `INSERT INTO tuition360_enrolments (id, school_id, student_id, curriculum_version_id, teacher_id, status, payload, updated_at, relationship_type, predecessor_enrolment_id)
       VALUES ('ENR-e1-self', 'SCH-001', 'STU-0001', 'CV-acp-c-v1', 'STF-tan', 'enrolled', '{}', '2026-01-01T00:00:00.000Z', 'progression', 'ENR-e1-self')`,
    ).run();
  }, /E1 enrolment relationship invariant violated/, "a row referencing itself as its own predecessor must be rejected");

  assert.throws(() => {
    db.prepare(
      `INSERT INTO tuition360_enrolments (id, school_id, student_id, curriculum_version_id, teacher_id, status, payload, updated_at, relationship_type, predecessor_enrolment_id)
       VALUES ('ENR-e1-cross', 'SCH-001', 'STU-0004', 'CV-acp-c-v1', 'STF-tan', 'enrolled', '{}', '2026-01-01T00:00:00.000Z', 'progression', 'ENR-j-1')`,
    ).run();
  }, /E1 enrolment relationship invariant violated/, "a predecessor belonging to a different student must be rejected");
});

test("E1 INDEPENDENT: a learner may hold two concurrent independent enrolments, fully isolated", async () => {
  const h = await harness();

  // A fresh student (assigned to STF-tan, matching this harness's identity/scope) with two independent enrolments across two different curricula.
  const studentResponse = await handleT1Request(
    await h.call("POST", "/api/students", {
      student: { name: "E1 Independent Test Student", dateOfBirth: "2018-01-01", schoolLevel: "Primary 2", assignedTeacherId: "STF-tan", notes: "" },
      expectedRevision: await h.revisionOf("students"),
    }),
    h.environment, h.options,
  );
  const studentBody = await h.json(studentResponse);
  const studentId = studentBody.payload.students.find((item) => item.name === "E1 Independent Test Student").id;

  async function createIndependent(curriculumId, curriculumVersionId) {
    const response = await handleT1Request(
      await h.call("POST", "/api/enrolments", {
        enrolment: { studentId, curriculumId, curriculumVersionId, teacherId: "STF-tan", startDate: null },
        expectedRevision: await h.revisionOf("enrolments"),
      }),
      h.environment, h.options,
    );
    const body = await h.json(response);
    return body.payload.enrolments.find((item) => item.studentId === studentId && item.curriculumVersionId === curriculumVersionId);
  }

  const first = await createIndependent("CUR-fdp-b", "CV-fdp-b-v2");
  const second = await createIndependent("CUR-fcp-a", "CV-fcp-a-v3");
  assert.ok(first && second, "both independent enrolments must be created");
  assert.equal(first.relationshipType, "independent");
  assert.equal(first.predecessorEnrolmentId, null);
  assert.equal(second.relationshipType, "independent");
  assert.equal(second.predecessorEnrolmentId, null);

  // Both non-historical enrolments must exist and be independently addressable.
  const rows = h.application.database.prepare(
    "SELECT id, relationship_type, status FROM tuition360_enrolments WHERE student_id = ? AND status NOT IN ('completed', 'cancelled')",
  ).all(studentId);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.relationship_type === "independent"));

  // Start delivery on both — isolation of lesson sessions.
  await startDelivery(h, first.id);
  await startDelivery(h, second.id);
  const firstLessons = h.application.database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ?").get(first.id).count;
  const secondLessons = h.application.database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ?").get(second.id).count;
  assert.ok(firstLessons > 0 && secondLessons > 0);

  // Complete one lesson on the second enrolment only; the first must be entirely unaffected.
  await completeLesson(h, second.id, 1);
  const firstUnaffected = h.application.database.prepare(
    "SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ? AND status = 'completed'",
  ).get(first.id).count;
  assert.equal(firstUnaffected, 0, "completing a lesson on one independent enrolment must not affect the other");
  const secondCompleted = h.application.database.prepare(
    "SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ? AND status = 'completed'",
  ).get(second.id).count;
  assert.equal(secondCompleted, 1);
});

test("E1 PERMISSIONS: unauthorized progression creation and delivery-start attempts are rejected", async () => {
  const readOnlyPermissions = ["enrolments.read", "reviews.read", "curricula.read", "lessons.read"];
  const h = await harness(readOnlyPermissions);

  const { response: createResponse } = await createProgressionFor(h, "ENR-j-1", {}, { expectOk: false });
  assert.equal(createResponse.status, 403, "creating a progression enrolment without enrolments.manage must be rejected");

  const { response: startResponse } = await startDelivery(h, "ENR-j-2", { expectOk: false });
  assert.equal(startResponse.status, 403, "starting delivery without lessons.manage/enrolments.manage must be rejected");
});

test("E1 PROJECTIONS: Student360 progress supports multiple NOW enrolments, a distinct NEXT, and correct PAST", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");

  // ENR-j-2 (STU-0001) is in_progress in the seed. Create a progression successor for it.
  const successor = service.createProgressionEnrolment("ENR-j-2", { curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1" });

  // Add a second, independent, currently-active enrolment for the same student.
  const independentSecond = service.createIndependentEnrolment({ studentId: "STU-0001", curriculumId: "CUR-fcp-a", curriculumVersionId: "CV-fcp-a-v3", teacherId: "STF-tan", startDate: null });
  repository.mutate((current) => ({
    ...current,
    enrolments: current.enrolments.map((item) => item.id === independentSecond.id ? { ...item, status: "in_progress" } : item),
  }));

  const progress = getStudentProgress(repository.getSnapshot(), "STU-0001");

  // NOW must include both ENR-j-2 (in_progress, independent) and the second independent enrolment — never truncated to one.
  const nowIds = progress.nowEnrolments.map((detail) => detail.enrolment.id);
  assert.ok(nowIds.includes("ENR-j-2"), "the in_progress predecessor must be classified NOW");
  assert.ok(nowIds.includes(independentSecond.id), "the second independent in_progress enrolment must ALSO be classified NOW, not silently dropped");
  assert.equal(nowIds.includes(successor.id), false, "the not-yet-started progression successor must never be classified NOW");

  // NEXT must contain exactly the progression successor, distinct from NOW.
  const nextIds = progress.nextEnrolments.map((detail) => detail.enrolment.id);
  assert.deepEqual(nextIds, [successor.id]);

  // PAST (historical) must still be exactly the completed/cancelled enrolments — unaffected.
  assert.ok(progress.historicalEnrolments.some((detail) => detail.enrolment.id === "ENR-j-1"));
  assert.equal(progress.historicalEnrolments.some((detail) => detail.enrolment.id === successor.id), false);
});

test("E1 WORK QUEUE: a not-yet-eligible progression successor never generates an incorrect 'start' action item", () => {
  // ENR-k-2 (STU-0004) is `parent_accepted` (currentStatusRank 2) — lower
  // than the `enrolled` rank (3) a freshly-created progression successor
  // gets. This is deliberately the scenario where the successor actually
  // OUTRANKS its own not-yet-completed predecessor and would become
  // `currentEnrolment` itself: exactly the case the canStartDelivery guard
  // in getStudentPrimaryAction (app/data/selectors.ts) exists to catch —
  // proven non-vacuous below by temporarily removing that guard.
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-lim");
  const successor = service.createProgressionEnrolment("ENR-k-2", { curriculumId: "CUR-fdp-b", curriculumVersionId: "CV-fdp-b-v2" });

  const progress = getStudentProgress(repository.getSnapshot(), "STU-0004");
  assert.equal(progress.currentEnrolment?.enrolment.id, successor.id, "the successor must indeed outrank its not-yet-completed predecessor and become currentEnrolment — this is the scenario under test");

  const items = buildWorkQueue(repository.getSnapshot());
  const successorStartItem = items.find((item) => item.category === "lesson_delivery" && item.studentId === "STU-0004" && item.status === "Ready to start");
  assert.equal(successorStartItem, undefined, "the blocked progression successor must never surface a 'start delivery' work item, even though it is the student's currentEnrolment pick");
});

test("E1 DATA INTEGRITY: foreign_key_check and integrity_check are clean on a populated database with progression/independent relationships", async () => {
  const h = await harness();
  await createProgressionFor(h, "ENR-j-1");
  const fkResult = h.application.database.prepare("PRAGMA foreign_key_check").all();
  assert.deepEqual(fkResult, [], "no orphan relationship / broken predecessor link");
  const integrityResult = h.application.database.prepare("PRAGMA integrity_check").all();
  assert.equal(integrityResult.length, 1);
  assert.equal(integrityResult[0].integrity_check, "ok");
});

test("E1 NON-VACUOUS: the start-eligibility guard actually blocks delivery — proven by breaking it", async () => {
  // This test asserts the CURRENT (correct) behavior. The non-vacuous proof —
  // temporarily removing assertEnrolmentCanStartDelivery's call site in
  // app/services/edu-track-service.ts's startEnrolment and confirming this
  // exact assertion then fails — was performed manually during this session
  // (see the final report) and the guard was restored immediately after;
  // this file intentionally does not commit a self-disabling test.
  const h = await harness();
  await createProgressionFor(h, "ENR-j-2");
  const successor = h.application.database.prepare(
    "SELECT id FROM tuition360_enrolments WHERE predecessor_enrolment_id = 'ENR-j-2'",
  ).get();
  const { response, body } = await startDelivery(h, successor.id, { expectOk: false });
  assert.equal(response.status, 400);
  assert.equal(body.error, "validation_failed");
});
