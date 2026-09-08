// Task 3 golden-journey acceptance: one deterministic run of the full student
// journey — student, guardian, screening (with a save/reload in the middle),
// parent decision, enrolment, real review scaffolding, lesson delivery
// through mid and final review, report generation, guardian report sharing
// and revocation, and a next-curriculum renewal that starts lesson delivery
// again — driven entirely through real worker HTTP handlers, test JWT auth,
// and one shared migrated node:sqlite database (no direct repository
// mutation, no fixture-array surgery, no seed-only shortcuts for anything
// this test creates itself).
//
// This intentionally reuses the same D1-shim/JWT harness already proven in
// tests/review-scaffold-organic-flow.test.mjs, tests/t9-report-sharing.test.mjs
// and tests/t10-curriculum-admin.test.mjs, chained across every worker route
// touched by the journey rather than any single feature.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleT1Request } from "../worker/t1-api.ts";
import { handleT2Request } from "../worker/t2-api.ts";
import { handleLessonRequest } from "../worker/lesson-api.ts";
import { handleTakeHomeNoteRequest } from "../worker/take-home-note-api.ts";
import { handleReviewRequest } from "../worker/review-api.ts";
import { handleNextCurriculumRequest } from "../worker/next-curriculum-api.ts";
import { handleShareRequest } from "../worker/share-api.ts";
import { handleParentReport } from "../worker/parent-report.ts";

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
  return { database, d1: applicationD1 };
}

function compositeDatabase(application, permissions) {
  const authorization = authDatabase(permissions);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") || sql.includes("audit_events") ? application.d1.prepare(sql) : authorization.prepare(sql);
    },
    batch: application.d1.batch,
  };
}

test("golden journey: student -> guardian -> screening -> parent decision -> enrolment -> real review scaffolding -> lesson delivery -> mid review -> final review -> report -> share -> revoke -> next curriculum -> lesson delivery again, entirely over real HTTP + JWT + migrated SQLite", async () => {
  const application = await applicationDatabase();
  const setup = new D1EduTrackRepository(application.d1, FULL_ACCESS_SCOPE);
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ALL_PERMISSIONS) };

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

  async function json(response) {
    assert.ok(response, "handler returned null — routing did not match");
    if (response.status >= 400) {
      const errorBody = await response.clone().json().catch(() => null);
      assert.fail(`unexpected ${response.status}: ${JSON.stringify(errorBody)}`);
    }
    return response.json();
  }

  // -------------------------------------------------------------------
  // Student -> Student360 seam: create the student.
  // -------------------------------------------------------------------
  const studentResponse = await handleT1Request(
    await call("POST", "/api/students", {
      student: { name: "Golden Journey Student", dateOfBirth: "2017-04-12", schoolLevel: "Primary 2", assignedTeacherId: "STF-tan", notes: "" },
      expectedRevision: await revisionOf("students"),
    }),
    environment,
    options,
  );
  const studentBody = await json(studentResponse);
  const student = studentBody.payload.students.find((item) => item.name === "Golden Journey Student");
  assert.ok(student, "the new student must be in the response payload");

  // -------------------------------------------------------------------
  // Add Guardian -> verify linked.
  // -------------------------------------------------------------------
  const guardianResponse = await handleT1Request(
    await call("POST", `/api/students/${student.id}`, {
      guardian: { name: "Golden Journey Guardian", relationship: "Parent", email: "guardian@example.invalid", phone: "+65 9123 4567", isPrimary: true },
      expectedRevision: await revisionOf("students"),
    }),
    environment,
    options,
  );
  const guardianBody = await json(guardianResponse);
  const guardian = guardianBody.payload.guardians.find((item) => item.name === "Golden Journey Guardian");
  assert.ok(guardian, "the new guardian must be in the response payload");

  const studentReadResponse = await handleT1Request(await call("GET", `/api/students/${student.id}`), environment, options);
  const studentReadBody = await json(studentReadResponse);
  assert.ok(studentReadBody.guardians.some((item) => item.id === guardian.id), "the guardian must show up linked when the student is read back");

  // -------------------------------------------------------------------
  // Start Screening -> save partial progress -> reload -> continue -> complete.
  // -------------------------------------------------------------------
  const startScreeningResponse = await handleT2Request(
    await call("POST", "/api/screenings", { screening: { studentId: student.id }, expectedRevision: await revisionOf("screenings") }),
    environment,
    options,
  );
  const startScreeningBody = await json(startScreeningResponse);
  const screening = startScreeningBody.payload.assessmentSessions.find((item) => item.studentId === student.id && item.status === "draft");
  assert.ok(screening, "the new screening must be in the response payload");

  const partialSaveResponse = await handleT2Request(
    await call("PATCH", `/api/screenings/${screening.id}`, {
      screening: { scores: ["70", "", "", ""], observations: "Partial notes from the first sitting." },
      expectedRevision: await revisionOf("screenings"),
    }),
    environment,
    options,
  );
  await json(partialSaveResponse);

  // Reload — a fresh GET against persisted state, not the in-memory response.
  const reloadedResponse = await handleT2Request(await call("GET", `/api/screenings/${screening.id}`), environment, options);
  const reloadedBody = await json(reloadedResponse);
  assert.equal(reloadedBody.screening.id, screening.id);
  assert.equal(reloadedBody.screening.status, "draft", "the screening must still be a draft after only a partial save");
  assert.equal(reloadedBody.screening.observations, "Partial notes from the first sitting.", "the partial save must actually persist and reload, not just live in the response");

  const completeRevisions = {
    screenings: await revisionOf("screenings"),
    students: await revisionOf("students"),
    enrolments: await revisionOf("enrolments"),
    reports: await revisionOf("reports"),
  };
  const completeScreeningResponse = await handleT2Request(
    await call("POST", `/api/screenings/${screening.id}/complete`, {
      screening: { scores: ["90", "90", "90", "90"], observations: "Strong baseline across every category." },
      expectedRevision: completeRevisions.screenings,
      expectedRevisions: completeRevisions,
    }),
    environment,
    options,
  );
  const completeScreeningBody = await json(completeScreeningResponse);
  const enrolmentsAfterComplete = completeScreeningBody.responses.find((item) => item.resource === "enrolments");
  const reportsAfterComplete = completeScreeningBody.responses.find((item) => item.resource === "reports");
  const recommendedEnrolment = enrolmentsAfterComplete.payload.enrolments.find((item) => item.studentId === student.id && item.sourceScreeningId === screening.id);
  assert.ok(recommendedEnrolment, "completing the screening must create a recommendation enrolment");
  assert.equal(recommendedEnrolment.status, "recommended");
  assert.equal(recommendedEnrolment.curriculumVersionId, "CV-acp-c-v1", "a 90-score screening must recommend the tier_a published version");
  const screeningReport = reportsAfterComplete.payload.reportVersions.find((item) => item.studentId === student.id && item.type === "screening_evaluation");
  assert.ok(screeningReport, "completing the screening must publish a screening report");

  // -------------------------------------------------------------------
  // Record Parent Decision.
  // -------------------------------------------------------------------
  const decisionResponse = await handleT2Request(
    await call("POST", `/api/screenings/${screening.id}/decision`, { decision: "accepted", expectedRevision: await revisionOf("enrolments") }),
    environment,
    options,
  );
  const decisionBody = await json(decisionResponse);
  const acceptedEnrolment = decisionBody.payload.enrolments.find((item) => item.id === recommendedEnrolment.id);
  assert.equal(acceptedEnrolment.status, "parent_accepted");
  assert.equal(acceptedEnrolment.curriculumVersionId, "CV-acp-c-v1", "the exact recommended Published CurriculumVersion must survive into the accepted enrolment");

  // No delivery has started yet — the enrolment must not have review rows scaffolded before it does.
  assert.equal(
    application.database.prepare("SELECT count(*) AS count FROM tuition360_reviews WHERE enrolment_id = ?").get(acceptedEnrolment.id).count,
    0,
    "an accepted-but-not-started enrolment must have zero review rows",
  );

  // -------------------------------------------------------------------
  // Start Lesson Delivery -> this is the real creation path that must
  // scaffold the Review rows (mid + final), verified against persisted D1.
  // -------------------------------------------------------------------
  const startDeliveryResponse = await handleLessonRequest(
    await call("POST", "/api/lessons/start", { enrolmentId: acceptedEnrolment.id, expectedRevisions: { lessons: await revisionOf("lessons"), enrolments: await revisionOf("enrolments") } }),
    environment,
    ["start"],
    options,
  );
  const startDeliveryBody = await json(startDeliveryResponse);
  const reviewsOnStart = startDeliveryBody.responses.find((item) => item.resource === "reviews");
  assert.ok(reviewsOnStart, "starting delivery must return a reviews resource entry");
  assert.equal(reviewsOnStart.patch.reviews.length, 2, "starting delivery must scaffold exactly a mid and a final review");

  const reviewRows = application.database.prepare(
    "SELECT id, kind, status, json_extract(payload, '$.dueAfterLessonOrder') AS dueAfterLessonOrder FROM tuition360_reviews WHERE enrolment_id = ? ORDER BY kind",
  ).all(acceptedEnrolment.id);
  assert.equal(reviewRows.length, 2, "both review rows must actually be persisted to migrated SQLite, not just echoed in the response");
  const midReviewId = reviewRows.find((row) => row.kind === "mid_review").id;
  const finalReviewId = reviewRows.find((row) => row.kind === "final_review").id;
  assert.equal(reviewRows.find((row) => row.kind === "mid_review").dueAfterLessonOrder, 8);
  assert.equal(reviewRows.find((row) => row.kind === "final_review").dueAfterLessonOrder, 16);

  async function lessonsFor(enrolmentId) {
    const response = await handleLessonRequest(await call("GET", `/api/lessons?enrolmentId=${enrolmentId}`), environment, [], options);
    const body = await json(response);
    return [...body.lessons].sort((left, right) => left.lessonOrder - right.lessonOrder);
  }

  async function completeLesson(enrolmentId, order, { withProgressAndTakeHome = false } = {}) {
    const lesson = (await lessonsFor(enrolmentId)).find((item) => item.lessonOrder === order);
    assert.ok(lesson, `lesson order ${order} must exist for enrolment ${enrolmentId}`);

    if (withProgressAndTakeHome) {
      // Lesson 1 -> save Lesson notes.
      const progressResponse = await handleLessonRequest(
        await call("PATCH", `/api/lessons/${lesson.id}`, {
          lesson: { activitiesConducted: ["Greeting routine"], teacherObservations: "Settled in well; engaged throughout." },
          expectedRevisions: { lessons: await revisionOf("lessons"), enrolments: await revisionOf("enrolments") },
        }),
        environment,
        [lesson.id],
        options,
      );
      await json(progressResponse);

      // Reload the lesson session directly from persistence and confirm the note survived.
      const reloadedLesson = await handleLessonRequest(await call("GET", `/api/lessons/${lesson.id}`), environment, [lesson.id], options);
      const reloadedLessonBody = await json(reloadedLesson);
      assert.equal(reloadedLessonBody.lesson.teacherObservations, "Settled in well; engaged throughout.");

      // -> save Take-home note (its own record, not a reintroduced assignment/tracking concept).
      const takeHomeResponse = await handleTakeHomeNoteRequest(
        await call("POST", "/api/take-home-notes", { note: { lessonSessionId: lesson.id, note: "Practice greetings with a family member for 10 minutes." }, expectedRevision: await revisionOf("assignments") }),
        environment,
        [],
        options,
      );
      const takeHomeBody = await json(takeHomeResponse);
      assert.equal(takeHomeBody.patch.takeHomeNotes.length, 1);
      assert.equal(takeHomeBody.patch.takeHomeNotes[0].lessonSessionId, lesson.id);
    }

    const completeResponse = await handleLessonRequest(
      await call("POST", `/api/lessons/${lesson.id}/complete`, {
        lesson: { activitiesConducted: ["Delivered"], teacherObservations: `Lesson ${order} complete.`, resultSummary: null },
        expectedRevisions: { lessons: await revisionOf("lessons"), enrolments: await revisionOf("enrolments") },
      }),
      environment,
      [lesson.id, "complete"],
      options,
    );
    const completeBody = await json(completeResponse);
    const completedLesson = completeBody.responses.find((item) => item.resource === "lessons").patch.lessonSessions.find((item) => item.id === lesson.id);
    assert.equal(completedLesson.status, "completed");
    return completeBody;
  }

  // -------------------------------------------------------------------
  // Lesson 1 -> save Lesson notes -> save Take-home note -> complete.
  // Continue Lessons 2..8 (lesson 8 is the mid-review milestone).
  // -------------------------------------------------------------------
  await completeLesson(acceptedEnrolment.id, 1, { withProgressAndTakeHome: true });
  for (let order = 2; order <= 8; order += 1) await completeLesson(acceptedEnrolment.id, order);

  // -------------------------------------------------------------------
  // Mid-Stage Review becomes available -> start -> save -> complete ->
  // progress Report generated -> Enrolment remains in_progress.
  // -------------------------------------------------------------------
  const midStartRevision = application.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(midReviewId).revision;
  const midStartResponse = await handleReviewRequest(
    await call("POST", `/api/reviews/${midReviewId}/start`, { revision: midStartRevision, expectedRevisions: { reviews: await revisionOf("reviews") } }),
    environment,
    [midReviewId, "start"],
    options,
  );
  await json(midStartResponse);
  const midInProgressRow = application.database.prepare("SELECT status, revision FROM tuition360_reviews WHERE id = ?").get(midReviewId);
  assert.equal(midInProgressRow.status, "in_progress");

  const midSaveResponse = await handleReviewRequest(
    await call("PATCH", `/api/reviews/${midReviewId}`, {
      revision: midInProgressRow.revision,
      expectedRevisions: { reviews: await revisionOf("reviews") },
      review: { scores: ["80", "80", "80", "80"], observations: "Solid mid-point progress.", outcome: "progressing", recommendation: null },
    }),
    environment,
    [midReviewId],
    options,
  );
  await json(midSaveResponse);

  const midSavedRevision = application.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(midReviewId).revision;
  const midCompleteResponse = await handleReviewRequest(
    await call("POST", `/api/reviews/${midReviewId}/complete`, {
      revision: midSavedRevision,
      expectedRevisions: { reviews: await revisionOf("reviews"), reports: await revisionOf("reports"), enrolments: await revisionOf("enrolments") },
      review: { scores: ["80", "80", "80", "80"], observations: "Solid mid-point progress.", outcome: "progressing", recommendation: null },
    }),
    environment,
    [midReviewId, "complete"],
    options,
  );
  const midCompleteBody = await json(midCompleteResponse);
  assert.equal(midCompleteBody.responses.find((item) => item.resource === "reviews").patch.reviews.find((item) => item.id === midReviewId).status, "completed");
  const midReport = midCompleteBody.responses.find((item) => item.resource === "reports")?.patch.reportVersions[0];
  assert.ok(midReport, "completing the mid review must generate a report in the response");
  assert.equal(midReport.type, "mid_curriculum_progress");
  const enrolmentAfterMid = application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(acceptedEnrolment.id);
  assert.equal(enrolmentAfterMid.status, "in_progress", "the enrolment must remain in_progress after a mid review, not complete");

  // -------------------------------------------------------------------
  // Continue Lesson Delivery: complete the remaining lessons 9..16.
  // -------------------------------------------------------------------
  for (let order = 9; order <= 16; order += 1) await completeLesson(acceptedEnrolment.id, order);

  // -------------------------------------------------------------------
  // Final Lesson complete -> Final Review becomes obvious -> start -> save -> complete.
  // -------------------------------------------------------------------
  const finalStartRevision = application.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(finalReviewId).revision;
  const finalStartResponse = await handleReviewRequest(
    await call("POST", `/api/reviews/${finalReviewId}/start`, { revision: finalStartRevision, expectedRevisions: { reviews: await revisionOf("reviews") } }),
    environment,
    [finalReviewId, "start"],
    options,
  );
  await json(finalStartResponse);
  const finalInProgressRow = application.database.prepare("SELECT revision FROM tuition360_reviews WHERE id = ?").get(finalReviewId);

  const finalCompleteResponse = await handleReviewRequest(
    await call("POST", `/api/reviews/${finalReviewId}/complete`, {
      revision: finalInProgressRow.revision,
      expectedRevisions: { reviews: await revisionOf("reviews"), reports: await revisionOf("reports"), enrolments: await revisionOf("enrolments") },
      review: { scores: ["88", "88", "88", "88"], observations: "Ready to graduate this curriculum.", outcome: "completed", recommendation: "Move to the next curriculum." },
    }),
    environment,
    [finalReviewId, "complete"],
    options,
  );
  const finalCompleteBody = await json(finalCompleteResponse);
  assert.equal(finalCompleteBody.responses.find((item) => item.resource === "reviews").patch.reviews.find((item) => item.id === finalReviewId).status, "completed");
  const finalReport = finalCompleteBody.responses.find((item) => item.resource === "reports")?.patch.reportVersions[0];
  assert.ok(finalReport, "completing the final review must generate the curriculum-completion report");
  assert.equal(finalReport.type, "curriculum_completion");
  const enrolmentAfterFinal = application.database.prepare("SELECT status, json_extract(payload, '$.completedAt') AS completedAt FROM tuition360_enrolments WHERE id = ?").get(acceptedEnrolment.id);
  assert.equal(enrolmentAfterFinal.status, "completed", "completing the final review must complete the enrolment");
  assert.ok(enrolmentAfterFinal.completedAt);

  // -------------------------------------------------------------------
  // Share final Report -> select Guardian -> create share.
  // -------------------------------------------------------------------
  const shareResponse = await handleShareRequest(
    await call("POST", `/api/reports/${finalReport.id}/share`, { guardianId: guardian.id, expectedRevision: await revisionOf("reports") }),
    environment,
    [finalReport.id, "share"],
    options,
  );
  const shareBody = await json(shareResponse);
  const share = shareBody.patch.reportShares.find((item) => item.status === "sent");
  assert.ok(share, "creating a share must return the new active share, token included, for the staff link-reveal step");
  assert.ok(share.token);

  // -------------------------------------------------------------------
  // Parent opens link -> read-only Report shown.
  // -------------------------------------------------------------------
  const parentReadResponse = await handleParentReport(new Request(`https://tuition.example.invalid/api/parent/report/${share.token}`), application.d1);
  assert.equal(parentReadResponse.status, 200);
  const parentReadBody = await parentReadResponse.json();
  assert.equal(parentReadBody.report.id, finalReport.id);
  // Read-only: the payload is an allowlisted projection — no staff-only fields, and
  // "decision" is display-only data (null here, never a mutation affordance).
  assert.equal(parentReadBody.decision, null);
  assert.equal(parentReadBody.staffOnly, undefined);
  assert.equal(parentReadBody.report.recommendationCurriculumDefinitionId !== undefined, true);
  assert.equal(Object.prototype.hasOwnProperty.call(parentReadBody, "decisionId"), false);

  // -------------------------------------------------------------------
  // Staff revokes share -> Parent link unavailable.
  // -------------------------------------------------------------------
  const revokeResponse = await handleShareRequest(
    await call("POST", `/api/reports/${finalReport.id}/shares/${share.id}/revoke`, { expectedRevision: await revisionOf("reports") }),
    environment,
    [finalReport.id, "shares", share.id, "revoke"],
    options,
  );
  const revokeBody = await json(revokeResponse);
  assert.equal(revokeBody.patch.reportShares[0].status, "revoked");

  const parentReadAfterRevoke = await handleParentReport(new Request(`https://tuition.example.invalid/api/parent/report/${share.token}`), application.d1);
  assert.notEqual(parentReadAfterRevoke.status, 200, "the parent link must become unavailable immediately after revocation, reloaded from persistence");

  // -------------------------------------------------------------------
  // Start Next Curriculum -> select exact Published CurriculumVersion -> create Enrolment B.
  // -------------------------------------------------------------------
  const nextResponse = await handleNextCurriculumRequest(
    await call("POST", `/api/enrolments/${acceptedEnrolment.id}/next`, {
      sourceReviewId: finalReviewId,
      curriculumId: "CUR-acp-c",
      curriculumVersionId: "CV-acp-c-v1",
      expectedRevisions: { enrolments: await revisionOf("enrolments"), reviews: await revisionOf("reviews") },
    }),
    environment,
    [acceptedEnrolment.id, "next"],
    options,
  );
  const nextBody = await json(nextResponse);
  const enrolmentB = nextBody.responses.find((item) => item.resource === "enrolments").patch.enrolments[0];
  assert.equal(enrolmentB.previousEnrolmentId, acceptedEnrolment.id);
  assert.equal(enrolmentB.sourceReviewId, finalReviewId);
  assert.equal(enrolmentB.status, "enrolled");
  assert.equal(enrolmentB.curriculumVersionId, "CV-acp-c-v1");

  // Verify: Enrolment A historical (completed, pinned version untouched), Enrolment B operational/current.
  const enrolmentARow = application.database.prepare("SELECT status, curriculum_version_id AS curriculumVersionId FROM tuition360_enrolments WHERE id = ?").get(acceptedEnrolment.id);
  assert.equal(enrolmentARow.status, "completed");
  assert.equal(enrolmentARow.curriculumVersionId, "CV-acp-c-v1");
  const enrolmentBRow = application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get(enrolmentB.id);
  assert.equal(enrolmentBRow.status, "enrolled");

  // -------------------------------------------------------------------
  // Start Lessons for B -> real Lesson command snapshot loads -> LessonSessions created.
  // -------------------------------------------------------------------
  const startBResponse = await handleLessonRequest(
    await call("POST", "/api/lessons/start", { enrolmentId: enrolmentB.id, expectedRevisions: { lessons: await revisionOf("lessons"), enrolments: await revisionOf("enrolments") } }),
    environment,
    ["start"],
    options,
  );
  const startBBody = await json(startBResponse);
  assert.equal(startBBody.responses.find((item) => item.resource === "lessons").patch.lessonSessions.length, 16, "enrolment B must get its own fresh 16 LessonSessions materialised from the pinned curriculum version");

  const lessonBRows = application.database.prepare(
    "SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = ?",
  ).get(enrolmentB.id);
  assert.equal(lessonBRows.count, 16, "enrolment B's lesson sessions must actually be persisted to migrated SQLite");

  const reviewsForB = application.database.prepare("SELECT count(*) AS count FROM tuition360_reviews WHERE enrolment_id = ?").get(enrolmentB.id);
  assert.equal(reviewsForB.count, 2, "enrolment B must get its own scaffolded mid/final reviews too — the fix has to hold recursively across renewals");
});
