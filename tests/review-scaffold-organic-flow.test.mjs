// Regression coverage for the data-integrity audit finding: nothing ever
// created a Review row for an enrolment, so an organically-created enrolment
// (as opposed to one hand-seeded in app/data/seed.ts) could never legally
// complete, and createNextEnrolment could never find the completed final
// review it requires. These tests build a curriculum, publish it, enrol a
// student, deliver every lesson, and drive a review through its real
// lifecycle end to end — no seeded review fixtures anywhere in the chain.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleT1Request } from "../worker/t1-api.ts";
import { handleT2Request } from "../worker/t2-api.ts";
import { handleLessonRequest } from "../worker/lesson-api.ts";

function serviceFixture() {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  return { repository, service: new EduTrackService(repository, "STF-tan") };
}

async function resolve(value) {
  return value instanceof Promise ? value : value;
}

// ---------------------------------------------------------------------------
// In-memory / demo path: the full organic journey.
// ---------------------------------------------------------------------------

test("organic enrolment creation scaffolds review rows, and the full journey through to next-curriculum renewal works with zero seeded reviews", async () => {
  const { repository, service } = serviceFixture();

  const student = service.createStudent({
    name: "Organic Flow Student",
    dateOfBirth: "2017-03-01",
    schoolLevel: "Primary 2",
    assignedTeacherId: "STF-tan",
    notes: "",
  });

  const { definition, version: draft } = service.createCurriculum({
    name: "Organic Flow Programme",
    code: "OFP-1",
    description: "A curriculum authored entirely within this test.",
    targetTier: "tier_b",
    relatedAssessmentDefinitionId: "ASM-communication",
    midReviewLessonNumber: 1,
    expectedDurationWeeks: 4,
    finalReviewRequirements: "Both lessons complete; overall score and tier recorded.",
  });
  service.addLessonTemplate(draft.id, { title: "Lesson 1", overview: "Intro", objectives: ["Warm up"], plannedActivities: ["Greeting routine"] });
  service.addLessonTemplate(draft.id, { title: "Lesson 2", overview: "Consolidate", objectives: ["Recap"], plannedActivities: ["Guided practice"] });
  const published = service.publishCurriculumVersion(draft.id);
  assert.equal(published.status, "published");

  // --- createEnrolment is the code path under test: it must scaffold review rows. ---
  const enrolment = service.createEnrolment({
    studentId: student.id,
    curriculumId: definition.id,
    curriculumVersionId: published.id,
    startDate: null,
  });

  const scaffolded = repository.getSnapshot().reviews.filter((review) => review.enrolmentId === enrolment.id);
  assert.equal(scaffolded.length, 2, "enrolment creation must scaffold exactly a mid and a final review");
  const midReview = scaffolded.find((review) => review.kind === "mid_review");
  const finalReview = scaffolded.find((review) => review.kind === "final_review");
  assert.ok(midReview, "mid review must exist");
  assert.ok(finalReview, "final review must exist");
  assert.equal(midReview.status, "due");
  assert.equal(midReview.dueAfterLessonOrder, 1);
  assert.equal(midReview.studentId, student.id);
  assert.equal(midReview.curriculumVersionId, published.id);
  assert.equal(finalReview.status, "due");
  assert.equal(finalReview.dueAfterLessonOrder, 2);
  assert.equal(midReview.revision, 1);
  assert.equal(finalReview.revision, 1);

  // --- Deliver the curriculum. ---
  service.startEnrolment(enrolment.id);
  const lessons = repository.getSnapshot().lessonSessions
    .filter((lesson) => lesson.enrolmentId === enrolment.id)
    .sort((left, right) => left.lessonOrder - right.lessonOrder);
  assert.equal(lessons.length, 2);

  service.completeLesson(lessons[0].id, { activitiesConducted: ["Greeting routine"], teacherObservations: "Settled in well." });

  // --- Mid review: this is the assertion the audit's gap made impossible before the fix. ---
  const midSessionId = service.startReview(midReview.id, 1);
  assert.ok(midSessionId);
  const midInProgress = repository.getSnapshot().reviews.find((review) => review.id === midReview.id);
  assert.equal(midInProgress.status, "in_progress");
  service.completeReview(midReview.id, ["80", "80", "80", "80"], "Solid mid-point progress.", {
    outcome: "progressing",
    recommendation: null,
    expectedRevision: midInProgress.revision,
  });
  const midCompleted = repository.getSnapshot().reviews.find((review) => review.id === midReview.id);
  assert.equal(midCompleted.status, "completed");
  assert.ok(midCompleted.reportVersionId, "completing the mid review must produce a report");
  const midReport = repository.getSnapshot().reportVersions.find((report) => report.id === midCompleted.reportVersionId);
  assert.equal(midReport.type, "mid_curriculum_progress");

  service.completeLesson(lessons[1].id, { activitiesConducted: ["Guided practice"], teacherObservations: "Confident finish." });

  // --- Final review completes the enrolment. ---
  const finalSessionId = service.startReview(finalReview.id, 1);
  assert.ok(finalSessionId);
  const finalInProgress = repository.getSnapshot().reviews.find((review) => review.id === finalReview.id);
  service.completeReview(finalReview.id, ["85", "85", "85", "85"], "Ready for the next curriculum.", {
    outcome: "completed",
    recommendation: "Move to an advanced programme.",
    expectedRevision: finalInProgress.revision,
  });
  const finalCompleted = repository.getSnapshot().reviews.find((review) => review.id === finalReview.id);
  assert.equal(finalCompleted.status, "completed");
  const enrolmentAfterFinal = repository.getSnapshot().enrolments.find((item) => item.id === enrolment.id);
  assert.equal(enrolmentAfterFinal.status, "completed", "completing the final review must complete the enrolment");
  assert.ok(enrolmentAfterFinal.completedAt);

  // --- Full next-curriculum renewal chain: exactly what the audit found unreachable. ---
  const next = await resolve(service.createNextEnrolment(enrolment.id, finalReview.id, {
    curriculumId: definition.id,
    curriculumVersionId: published.id,
  }));
  assert.equal(next.previousEnrolmentId, enrolment.id);
  assert.equal(next.sourceReviewId, finalReview.id);
  assert.equal(next.status, "enrolled");

  // The renewal enrolment must get its own scaffolding too -- the fix has to hold recursively.
  const nextReviews = repository.getSnapshot().reviews.filter((review) => review.enrolmentId === next.id);
  assert.equal(nextReviews.length, 2);
  assert.ok(nextReviews.every((review) => review.status === "due"));
});

// ---------------------------------------------------------------------------
// In-memory / demo path: the screening -> recommendation -> parent-accept ->
// start-enrolment journey -- a THIRD way an Enrolment row gets created,
// entirely bypassing createEnrolment/createNextEnrolment. completeScreening()
// creates the recommendation enrolment directly (status "recommended"); it
// never gets review scaffolding at creation, so startEnrolment() must
// backfill it idempotently once delivery actually begins.
// ---------------------------------------------------------------------------

test("screening -> recommendation -> parent-accept -> start-enrolment backfills reviews with no seeded review fixtures", async () => {
  const { repository, service } = serviceFixture();

  const student = service.createStudent({
    name: "Screening Flow Student",
    dateOfBirth: "2017-06-01",
    schoolLevel: "Primary 2",
    assignedTeacherId: "STF-tan",
    notes: "",
  });

  const screeningId = service.startScreening(student.id, "STF-tan");
  // Score high enough to land in tier_a -> CUR-acp-c (CV-acp-c-v1: published, 16 lessons, midReviewLessonNumber 8).
  service.completeScreening(screeningId, ["90", "90", "90", "90"], "Strong baseline across every category.");

  const recommended = repository.getSnapshot().enrolments.find((item) => item.studentId === student.id && item.sourceScreeningId === screeningId);
  assert.ok(recommended, "completeScreening must create the recommendation enrolment");
  assert.equal(recommended.status, "recommended");
  assert.equal(recommended.curriculumVersionId, "CV-acp-c-v1");

  // This is the gap itself, made explicit: completeScreening creates the
  // enrolment directly, bypassing createEnrolment entirely, so nothing has
  // scaffolded reviews for it yet.
  assert.equal(
    repository.getSnapshot().reviews.filter((review) => review.enrolmentId === recommended.id).length,
    0,
    "the recommendation enrolment must not have reviews yet -- it hasn't started delivery",
  );

  service.recordRecommendationDecision(screeningId, "accepted");
  const accepted = repository.getSnapshot().enrolments.find((item) => item.id === recommended.id);
  assert.equal(accepted.status, "parent_accepted");
  assert.equal(
    repository.getSnapshot().reviews.filter((review) => review.enrolmentId === recommended.id).length,
    0,
    "accepting the recommendation still must not scaffold reviews -- delivery hasn't started",
  );

  // --- startEnrolment is the code path under test: it must backfill review rows. ---
  service.startEnrolment(recommended.id);
  const scaffolded = repository.getSnapshot().reviews.filter((review) => review.enrolmentId === recommended.id);
  assert.equal(scaffolded.length, 2, "starting delivery must backfill exactly a mid and a final review");
  const midReview = scaffolded.find((review) => review.kind === "mid_review");
  const finalReview = scaffolded.find((review) => review.kind === "final_review");
  assert.equal(midReview.dueAfterLessonOrder, 8, "mid review due-after must match CV-acp-c-v1's midReviewLessonNumber");
  assert.equal(finalReview.dueAfterLessonOrder, 16, "final review due-after must match CV-acp-c-v1's lesson count");
  assert.equal(midReview.status, "due");
  assert.equal(finalReview.status, "due");

  // Calling startEnrolment again (idempotent re-entry, e.g. a page refresh
  // mid-delivery) must not duplicate the scaffolding.
  service.startEnrolment(recommended.id);
  assert.equal(
    repository.getSnapshot().reviews.filter((review) => review.enrolmentId === recommended.id).length,
    2,
    "calling startEnrolment again must not create duplicate reviews",
  );

  // --- Deliver all 16 lessons, driving both reviews through their real lifecycle. ---
  const lessons = () => repository.getSnapshot().lessonSessions
    .filter((lesson) => lesson.enrolmentId === recommended.id)
    .sort((left, right) => left.lessonOrder - right.lessonOrder);
  assert.equal(lessons().length, 16);

  for (let order = 1; order <= 8; order += 1) {
    const lesson = lessons().find((item) => item.lessonOrder === order);
    service.completeLesson(lesson.id, { activitiesConducted: ["Delivered"], teacherObservations: `Lesson ${order} complete.` });
  }

  const midSessionId = service.startReview(midReview.id, 1);
  assert.ok(midSessionId);
  const midInProgress = repository.getSnapshot().reviews.find((review) => review.id === midReview.id);
  assert.equal(midInProgress.status, "in_progress");
  service.completeReview(midReview.id, ["82", "82", "82", "82"], "Halfway checkpoint looks strong.", {
    outcome: "progressing",
    recommendation: null,
    expectedRevision: midInProgress.revision,
  });
  assert.equal(repository.getSnapshot().reviews.find((review) => review.id === midReview.id).status, "completed");

  for (let order = 9; order <= 16; order += 1) {
    const lesson = lessons().find((item) => item.lessonOrder === order);
    service.completeLesson(lesson.id, { activitiesConducted: ["Delivered"], teacherObservations: `Lesson ${order} complete.` });
  }

  const finalSessionId = service.startReview(finalReview.id, 1);
  assert.ok(finalSessionId);
  const finalInProgress = repository.getSnapshot().reviews.find((review) => review.id === finalReview.id);
  service.completeReview(finalReview.id, ["88", "88", "88", "88"], "Ready to graduate this curriculum.", {
    outcome: "completed",
    recommendation: "Consider the next tier.",
    expectedRevision: finalInProgress.revision,
  });
  assert.equal(repository.getSnapshot().reviews.find((review) => review.id === finalReview.id).status, "completed");
  const finalEnrolment = repository.getSnapshot().enrolments.find((item) => item.id === recommended.id);
  assert.equal(finalEnrolment.status, "completed", "completing the final review must complete the enrolment");
});

// ---------------------------------------------------------------------------
// D1 / production path: worker route -> D1EduTrackRepository.replaceResources.
// ---------------------------------------------------------------------------

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};
const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
  "0013_take_home_notes.sql",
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

function d1(database, failAfter = null, stats = null) {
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
      if (stats) stats.lastBatchLength = statements.length;
      database.exec("BEGIN");
      try {
        const results = [];
        for (const [index, statement] of statements.entries()) {
          results.push(await statement.run());
          if (failAfter !== null && index + 1 === failAfter) throw new Error("injected persistence failure");
        }
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function applicationDatabase(failAfter = null, stats = null) {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  // Seeding must never trip the injected failure -- only the operation under
  // test should, so seeding uses its own non-failing D1 wrapper on the same
  // underlying sqlite database.
  const setup = new D1EduTrackRepository(d1(database), FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await setup.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  database.prepare(
    "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
  ).run("user-1", "STF-tan", "2026-01-01T00:00:00.000Z");
  const applicationD1 = d1(database, failAfter, stats);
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

async function postJson(privateKey, path, body) {
  const token = await identityToken(privateKey);
  return new Request(`https://tuition.example.invalid${path}`, {
    method: "POST",
    headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("D1 path: creating an enrolment through the worker route persists real review rows, not just the enrolment", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["enrolments.manage"]) };

  const body = { enrolment: { studentId: "STU-0001", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", teacherId: "STF-tan", startDate: null }, expectedRevision: 1 };
  const created = await handleT1Request(await postJson(privateKey, "/api/enrolments", body), environment, options);
  assert.equal(created?.status, 200);
  const createdJson = await created.json();
  const enrolment = createdJson.payload.enrolments.find((item) => item.studentId === "STU-0001" && item.curriculumVersionId === "CV-acp-c-v1" && item.status === "enrolled");
  assert.ok(enrolment, "the new enrolment must be in the response payload");

  const reviewRows = application.database.prepare(
    "SELECT kind, status, json_extract(payload, '$.dueAfterLessonOrder') AS dueAfterLessonOrder, reviewer_id AS reviewerId, revision FROM tuition360_reviews WHERE enrolment_id = ? ORDER BY kind",
  ).all(enrolment.id);
  assert.equal(reviewRows.length, 2, "both a mid and a final review row must be persisted to D1");
  const midRow = reviewRows.find((row) => row.kind === "mid_review");
  const finalRow = reviewRows.find((row) => row.kind === "final_review");
  assert.equal(midRow.status, "due");
  assert.equal(midRow.dueAfterLessonOrder, 8, "mid review due-after must match the pinned version's midReviewLessonNumber");
  assert.equal(finalRow.status, "due");
  assert.equal(finalRow.dueAfterLessonOrder, 16, "final review due-after must match the pinned version's lesson count");
  assert.equal(midRow.reviewerId, "STF-tan");
  assert.equal(finalRow.reviewerId, "STF-tan");
  assert.equal(midRow.revision, 1);

  const reviewsRevisionRow = application.database.prepare(
    "SELECT revision FROM tuition360_resource_revisions WHERE resource_key = ?",
  ).get("tuition360:reviews");
  assert.equal(reviewsRevisionRow.revision, 2, "the reviews resource revision must be bumped from its seeded value, not left stale");
});

test("D1 path: a failure anywhere in the batch rolls back the enrolment AND its review scaffolding together", async () => {
  // Discover the real batch length first (mirrors the T7 rollback-loop pattern).
  const probeStats = {};
  const probe = await applicationDatabase(null, probeStats);
  {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const options = { keySet: async () => publicKey };
    const environment = { ...baseEnvironment, DB: compositeDatabase(probe, ["enrolments.manage"]) };
    const body = { enrolment: { studentId: "STU-0001", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", teacherId: "STF-tan", startDate: null }, expectedRevision: 1 };
    const created = await handleT1Request(await postJson(privateKey, "/api/enrolments", body), environment, options);
    assert.equal(created?.status, 200);
  }
  assert.ok(probeStats.lastBatchLength > 0);

  for (let failAfter = 1; failAfter <= probeStats.lastBatchLength; failAfter += 1) {
    const fixture = await applicationDatabase(failAfter);
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const options = { keySet: async () => publicKey };
    const environment = { ...baseEnvironment, DB: compositeDatabase(fixture, ["enrolments.manage"]) };
    const beforeEnrolmentCount = fixture.database.prepare("SELECT count(*) AS count FROM tuition360_enrolments").get().count;
    const beforeReviewCount = fixture.database.prepare("SELECT count(*) AS count FROM tuition360_reviews").get().count;
    const body = { enrolment: { studentId: "STU-0001", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", teacherId: "STF-tan", startDate: null }, expectedRevision: 1 };
    const response = await handleT1Request(await postJson(privateKey, "/api/enrolments", body), environment, options);
    assert.equal(response?.status, 500, `failAfter=${failAfter} must surface as a failure, not a silent partial write`);
    assert.equal(
      fixture.database.prepare("SELECT count(*) AS count FROM tuition360_enrolments").get().count,
      beforeEnrolmentCount,
      `failAfter=${failAfter}: no enrolment row must be left behind`,
    );
    assert.equal(
      fixture.database.prepare("SELECT count(*) AS count FROM tuition360_reviews").get().count,
      beforeReviewCount,
      `failAfter=${failAfter}: no orphaned review row must be left behind either`,
    );
  }
});

// ---------------------------------------------------------------------------
// D1 / production path for startEnrolment's backfill: the screening ->
// recommendation -> parent-accept portion now goes through the real T1/T2
// HTTP routes with full JWT authorization, exactly like the rest of this
// file -- worker/t2-api.ts previously didn't accept the test-injectable
// authorizationOptions the other worker routes do, which is what forced this
// helper to drive the flow directly against the domain service before.
// startEnrolment itself, which is what the review-scaffolding fix actually
// changed, goes through the real handleLessonRequest HTTP route below.
// ---------------------------------------------------------------------------

async function seedRecommendedEnrolment(application) {
  const setup = new D1EduTrackRepository(application.applicationD1, FULL_ACCESS_SCOPE);
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = {
    ...baseEnvironment,
    DB: compositeDatabase(application, ["students.manage", "screenings.manage", "enrolments.manage"]),
  };

  // --- Create the student through the real T1 HTTP route. ---
  const studentsRevisionBeforeCreate = (await setup.readResource("students")).revision;
  const studentBody = {
    student: { name: "HTTP Screening Flow Student", dateOfBirth: "2017-08-01", schoolLevel: "Primary 2", assignedTeacherId: "STF-tan", notes: "" },
    expectedRevision: studentsRevisionBeforeCreate,
  };
  const studentResponse = await handleT1Request(await postJson(privateKey, "/api/students", studentBody), environment, options);
  assert.equal(studentResponse?.status, 200, JSON.stringify(await studentResponse?.clone().json().catch(() => null)));
  const student = (await studentResponse.json()).payload.students.find((item) => item.name === "HTTP Screening Flow Student");
  assert.ok(student, "the new student must be in the response payload");

  // --- Start the screening through the real T2 HTTP route. Mirrors real
  // request boundaries: the screening session is created and persisted
  // (POST /api/screenings) before it's ever completed (POST .../complete)
  // -- completing it in the same D1 write as creating it trips the
  // enrolment's compound (source_screening_id, student_id) FK, since
  // assessment_sessions persists after enrolments in PERSISTENCE_ORDER and
  // production never needs it to, because the screening already exists in
  // D1 by the time completion happens. ---
  const screeningsRevisionBeforeStart = (await setup.readResource("screenings")).revision;
  const startBody = { screening: { studentId: student.id }, expectedRevision: screeningsRevisionBeforeStart };
  const startResponse = await handleT2Request(await postJson(privateKey, "/api/screenings", startBody), environment, options);
  assert.equal(startResponse?.status, 200, JSON.stringify(await startResponse?.clone().json().catch(() => null)));
  const screening = (await startResponse.json()).payload.assessmentSessions.find((item) => item.studentId === student.id && item.status === "draft");
  assert.ok(screening, "the new screening must be in the response payload");

  // --- Complete the screening through the real T2 HTTP route -- this is
  // what creates the recommendation enrolment directly, bypassing
  // createEnrolment entirely. ---
  const revisionsBeforeComplete = {
    screenings: (await setup.readResource("screenings")).revision,
    students: (await setup.readResource("students")).revision,
    enrolments: (await setup.readResource("enrolments")).revision,
    reports: (await setup.readResource("reports")).revision,
  };
  const completeBody = {
    screening: { scores: ["90", "90", "90", "90"], observations: "Strong baseline across every category." },
    expectedRevision: revisionsBeforeComplete.screenings,
    expectedRevisions: { students: revisionsBeforeComplete.students, enrolments: revisionsBeforeComplete.enrolments, reports: revisionsBeforeComplete.reports },
  };
  const completeResponse = await handleT2Request(await postJson(privateKey, `/api/screenings/${screening.id}/complete`, completeBody), environment, options);
  assert.equal(completeResponse?.status, 200, JSON.stringify(await completeResponse?.clone().json().catch(() => null)));
  const enrolmentsAfterComplete = (await completeResponse.json()).responses.find((item) => item.resource === "enrolments");
  assert.ok(enrolmentsAfterComplete, "the complete response must include the enrolments resource");
  const recommended = enrolmentsAfterComplete.payload.enrolments.find((item) => item.studentId === student.id && item.sourceScreeningId === screening.id);
  assert.ok(recommended, "completeScreening must create the recommendation enrolment");
  assert.equal(recommended.status, "recommended");
  assert.equal(
    application.database.prepare("SELECT count(*) AS count FROM tuition360_reviews WHERE enrolment_id = ?").get(recommended.id).count,
    0,
    "the recommendation enrolment must not have reviews yet -- it hasn't started delivery",
  );

  // --- Record the parent's acceptance through the real T2 HTTP route. ---
  const enrolmentsRevisionBeforeDecision = (await setup.readResource("enrolments")).revision;
  const decisionBody = { decision: "accepted", expectedRevision: enrolmentsRevisionBeforeDecision };
  const decisionResponse = await handleT2Request(await postJson(privateKey, `/api/screenings/${screening.id}/decision`, decisionBody), environment, options);
  assert.equal(decisionResponse?.status, 200, JSON.stringify(await decisionResponse?.clone().json().catch(() => null)));
  assert.equal(
    application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(recommended.id).status,
    "parent_accepted",
  );
  assert.equal(
    application.database.prepare("SELECT count(*) AS count FROM tuition360_reviews WHERE enrolment_id = ?").get(recommended.id).count,
    0,
    "accepting the recommendation still must not scaffold reviews -- delivery hasn't started",
  );

  const [lessonsRevision, enrolmentsRevision] = await Promise.all([
    setup.readResource("lessons").then((resource) => resource.revision),
    setup.readResource("enrolments").then((resource) => resource.revision),
  ]);
  return { enrolmentId: recommended.id, lessonsRevision, enrolmentsRevision };
}

test("D1 path: starting an enrolment with no reviews through the real worker route backfills them", async () => {
  const application = await applicationDatabase();
  const { enrolmentId, lessonsRevision, enrolmentsRevision } = await seedRecommendedEnrolment(application);
  assert.equal(
    application.database.prepare("SELECT count(*) AS count FROM tuition360_reviews WHERE enrolment_id = ?").get(enrolmentId).count,
    0,
  );

  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["lessons.manage", "enrolments.manage"]) };
  const body = { enrolmentId, expectedRevisions: { lessons: lessonsRevision, enrolments: enrolmentsRevision } };
  const started = await handleLessonRequest(await postJson(privateKey, "/api/lessons/start", body), environment, ["start"], options);
  assert.equal(started?.status, 200);
  const startedJson = await started.json();
  const reviewsResponse = startedJson.responses.find((item) => item.resource === "reviews");
  assert.ok(reviewsResponse, "the response must include a reviews resource entry");
  assert.equal(reviewsResponse.patch.reviews.length, 2, "the response must carry the two newly backfilled reviews");

  const reviewRows = application.database.prepare(
    "SELECT kind, status, json_extract(payload, '$.dueAfterLessonOrder') AS dueAfterLessonOrder FROM tuition360_reviews WHERE enrolment_id = ? ORDER BY kind",
  ).all(enrolmentId);
  assert.equal(reviewRows.length, 2, "both review rows must actually be persisted to D1");
  assert.equal(reviewRows.find((row) => row.kind === "mid_review").dueAfterLessonOrder, 8);
  assert.equal(reviewRows.find((row) => row.kind === "final_review").dueAfterLessonOrder, 16);

  const reviewsRevisionRow = application.database.prepare(
    "SELECT revision FROM tuition360_resource_revisions WHERE resource_key = ?",
  ).get("tuition360:reviews");
  assert.ok(reviewsRevisionRow, "the reviews resource revision counter must exist after the backfill");
});

test("D1 path: a failure anywhere in the start-enrolment batch rolls back lessons, enrolment, AND the review backfill together", async () => {
  const probeStats = {};
  const probeApplication = await applicationDatabase(null, probeStats);
  const probeSeed = await seedRecommendedEnrolment(probeApplication);
  {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const options = { keySet: async () => publicKey };
    const environment = { ...baseEnvironment, DB: compositeDatabase(probeApplication, ["lessons.manage", "enrolments.manage"]) };
    const body = { enrolmentId: probeSeed.enrolmentId, expectedRevisions: { lessons: probeSeed.lessonsRevision, enrolments: probeSeed.enrolmentsRevision } };
    const started = await handleLessonRequest(await postJson(privateKey, "/api/lessons/start", body), environment, ["start"], options);
    assert.equal(started?.status, 200);
  }
  assert.ok(probeStats.lastBatchLength > 0);

  for (let failAfter = 1; failAfter <= probeStats.lastBatchLength; failAfter += 1) {
    const fixture = await applicationDatabase(null);
    const seeded = await seedRecommendedEnrolment(fixture);
    // Re-open the same underlying database with a failure-injecting D1 wrapper
    // for the operation under test, mirroring seedRecommendedEnrolment's own
    // non-failing setup/operation split.
    fixture.applicationD1 = d1(fixture.database, failAfter);

    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const options = { keySet: async () => publicKey };
    const environment = { ...baseEnvironment, DB: compositeDatabase(fixture, ["lessons.manage", "enrolments.manage"]) };
    const beforeLessonCount = fixture.database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ?").get(seeded.enrolmentId).count;
    const beforeReviewCount = fixture.database.prepare("SELECT count(*) AS count FROM tuition360_reviews WHERE enrolment_id = ?").get(seeded.enrolmentId).count;
    assert.equal(beforeLessonCount, 0);
    assert.equal(beforeReviewCount, 0);
    const body = { enrolmentId: seeded.enrolmentId, expectedRevisions: { lessons: seeded.lessonsRevision, enrolments: seeded.enrolmentsRevision } };
    const response = await handleLessonRequest(await postJson(privateKey, "/api/lessons/start", body), environment, ["start"], options);
    assert.equal(response?.status, 500, `failAfter=${failAfter} must surface as a failure, not a silent partial write`);
    assert.equal(
      fixture.database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ?").get(seeded.enrolmentId).count,
      beforeLessonCount,
      `failAfter=${failAfter}: no lesson session must be left behind`,
    );
    assert.equal(
      fixture.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(seeded.enrolmentId).status,
      "parent_accepted",
      `failAfter=${failAfter}: the enrolment must not be left half-started`,
    );
    assert.equal(
      fixture.database.prepare("SELECT count(*) AS count FROM tuition360_reviews WHERE enrolment_id = ?").get(seeded.enrolmentId).count,
      beforeReviewCount,
      `failAfter=${failAfter}: no orphaned review row must be left behind either`,
    );
  }
});
