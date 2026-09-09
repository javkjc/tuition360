// Shared "one iteration of the golden journey" runner for S3 stability
// scripts (soak, retry, concurrency). Runs the full student -> ... -> next
// curriculum -> lessons-again journey against a caller/environment supplied
// by the harness, entirely over real worker HTTP handlers. Returns every id
// it created plus final DB counts so callers can check for contamination.

import { handleT1Request } from "../../worker/t1-api.ts";
import { handleT2Request } from "../../worker/t2-api.ts";
import { handleLessonRequest } from "../../worker/lesson-api.ts";
import { handleReviewRequest } from "../../worker/review-api.ts";
import { handleNextCurriculumRequest } from "../../worker/next-curriculum-api.ts";
import { handleShareRequest } from "../../worker/share-api.ts";
import { handleParentReport } from "../../worker/parent-report.ts";

async function json(response) {
  if (!response) throw new Error("handler returned null — routing did not match");
  if (response.status >= 400) {
    const body = await response.clone().json().catch(() => null);
    throw new Error(`unexpected ${response.status}: ${JSON.stringify(body)}`);
  }
  return response.json();
}

/**
 * @param {object} deps
 * @param {(method: string, path: string, body?: unknown) => Promise<Request>} deps.call
 * @param {object} deps.environment
 * @param {object} deps.options
 * @param {(resource: string) => Promise<number>} deps.revisionOf
 * @param {string} deps.label unique-ish label for this iteration (used in student name)
 */
export async function runGoldenJourney({ call, environment, options, revisionOf, label }) {
  const studentResponse = await handleT1Request(
    await call("POST", "/api/students", {
      student: { name: `Soak Student ${label}`, dateOfBirth: "2017-04-12", schoolLevel: "Primary 2", assignedTeacherId: "STF-tan", notes: "" },
      expectedRevision: await revisionOf("students"),
    }),
    environment, options,
  );
  const studentBody = await json(studentResponse);
  const student = studentBody.payload.students.find((item) => item.name === `Soak Student ${label}`);
  if (!student) throw new Error("student not created");

  const guardianResponse = await handleT1Request(
    await call("POST", `/api/students/${student.id}`, {
      guardian: { name: `Soak Guardian ${label}`, relationship: "Parent", email: `guardian.${label}@example.invalid`, phone: "+65 9123 4567", isPrimary: true },
      expectedRevision: await revisionOf("students"),
    }),
    environment, options,
  );
  const guardianBody = await json(guardianResponse);
  const guardian = guardianBody.payload.guardians.find((item) => item.name === `Soak Guardian ${label}`);
  if (!guardian) throw new Error("guardian not created");

  const startScreeningResponse = await handleT2Request(
    await call("POST", "/api/screenings", { screening: { studentId: student.id }, expectedRevision: await revisionOf("screenings") }),
    environment, options,
  );
  const startScreeningBody = await json(startScreeningResponse);
  const screening = startScreeningBody.payload.assessmentSessions.find((item) => item.studentId === student.id && item.status === "draft");
  if (!screening) throw new Error("screening not created");

  const completeRevisions = {
    screenings: await revisionOf("screenings"),
    students: await revisionOf("students"),
    enrolments: await revisionOf("enrolments"),
    reports: await revisionOf("reports"),
  };
  const completeScreeningResponse = await handleT2Request(
    await call("POST", `/api/screenings/${screening.id}/complete`, {
      screening: { scores: ["90", "90", "90", "90"], observations: "Strong baseline." },
      expectedRevision: completeRevisions.screenings,
      expectedRevisions: completeRevisions,
    }),
    environment, options,
  );
  const completeScreeningBody = await json(completeScreeningResponse);
  const enrolmentsAfterComplete = completeScreeningBody.responses.find((item) => item.resource === "enrolments");
  const recommendedEnrolment = enrolmentsAfterComplete.payload.enrolments.find((item) => item.studentId === student.id && item.sourceScreeningId === screening.id);
  if (!recommendedEnrolment) throw new Error("enrolment not created by screening completion");

  const decisionResponse = await handleT2Request(
    await call("POST", `/api/screenings/${screening.id}/decision`, { decision: "accepted", expectedRevision: await revisionOf("enrolments") }),
    environment, options,
  );
  const decisionBody = await json(decisionResponse);
  const acceptedEnrolment = decisionBody.payload.enrolments.find((item) => item.id === recommendedEnrolment.id);
  if (!acceptedEnrolment || acceptedEnrolment.status !== "parent_accepted") throw new Error("parent decision failed");

  const startDeliveryResponse = await handleLessonRequest(
    await call("POST", "/api/lessons/start", { enrolmentId: acceptedEnrolment.id, expectedRevisions: { lessons: await revisionOf("lessons"), enrolments: await revisionOf("enrolments") } }),
    environment, ["start"], options,
  );
  const startDeliveryBody = await json(startDeliveryResponse);
  const reviewsOnStart = startDeliveryBody.responses.find((item) => item.resource === "reviews");
  if (!reviewsOnStart || reviewsOnStart.patch.reviews.length !== 2) throw new Error("review scaffolding missing on start");
  const midReviewId = reviewsOnStart.patch.reviews.find((item) => item.kind === "mid_review").id;
  const finalReviewId = reviewsOnStart.patch.reviews.find((item) => item.kind === "final_review").id;

  async function lessonsFor(enrolmentId) {
    const response = await handleLessonRequest(await call("GET", `/api/lessons?enrolmentId=${enrolmentId}`), environment, [], options);
    const body = await json(response);
    return [...body.lessons].sort((left, right) => left.lessonOrder - right.lessonOrder);
  }

  async function completeLesson(enrolmentId, order) {
    const lesson = (await lessonsFor(enrolmentId)).find((item) => item.lessonOrder === order);
    if (!lesson) throw new Error(`lesson order ${order} missing for ${enrolmentId}`);
    const completeResponse = await handleLessonRequest(
      await call("POST", `/api/lessons/${lesson.id}/complete`, {
        lesson: { activitiesConducted: ["Delivered"], teacherObservations: `Lesson ${order} complete.`, resultSummary: null },
        expectedRevisions: { lessons: await revisionOf("lessons"), enrolments: await revisionOf("enrolments") },
      }),
      environment, [lesson.id, "complete"], options,
    );
    return json(completeResponse);
  }

  for (let order = 1; order <= 8; order += 1) await completeLesson(acceptedEnrolment.id, order);

  const midStartResponse = await handleReviewRequest(
    await call("POST", `/api/reviews/${midReviewId}/start`, { revision: 1, expectedRevisions: { reviews: await revisionOf("reviews") } }),
    environment, [midReviewId, "start"], options,
  );
  await json(midStartResponse);
  const midCompleteResponse = await handleReviewRequest(
    await call("POST", `/api/reviews/${midReviewId}/complete`, {
      revision: 2,
      expectedRevisions: { reviews: await revisionOf("reviews"), reports: await revisionOf("reports"), enrolments: await revisionOf("enrolments") },
      review: { scores: ["80", "80", "80", "80"], observations: "Solid mid-point progress.", outcome: "progressing", recommendation: null },
    }),
    environment, [midReviewId, "complete"], options,
  );
  await json(midCompleteResponse);

  for (let order = 9; order <= 16; order += 1) await completeLesson(acceptedEnrolment.id, order);

  const finalStartResponse = await handleReviewRequest(
    await call("POST", `/api/reviews/${finalReviewId}/start`, { revision: 1, expectedRevisions: { reviews: await revisionOf("reviews") } }),
    environment, [finalReviewId, "start"], options,
  );
  await json(finalStartResponse);
  const finalCompleteResponse = await handleReviewRequest(
    await call("POST", `/api/reviews/${finalReviewId}/complete`, {
      revision: 2,
      expectedRevisions: { reviews: await revisionOf("reviews"), reports: await revisionOf("reports"), enrolments: await revisionOf("enrolments") },
      review: { scores: ["88", "88", "88", "88"], observations: "Ready to graduate.", outcome: "completed", recommendation: "Move to the next curriculum." },
    }),
    environment, [finalReviewId, "complete"], options,
  );
  const finalCompleteBody = await json(finalCompleteResponse);
  const finalReport = finalCompleteBody.responses.find((item) => item.resource === "reports")?.patch.reportVersions[0];
  if (!finalReport) throw new Error("final report not created");

  const shareResponse = await handleShareRequest(
    await call("POST", `/api/reports/${finalReport.id}/share`, { guardianId: guardian.id, expectedRevision: await revisionOf("reports") }),
    environment, [finalReport.id, "share"], options,
  );
  const shareBody = await json(shareResponse);
  const share = shareBody.patch.reportShares.find((item) => item.status === "sent");
  if (!share) throw new Error("share not created");

  const parentReadResponse = await handleParentReport(new Request(`https://tuition.example.invalid/api/parent/report/${share.token}`), environment.DB);
  if (parentReadResponse.status !== 200) throw new Error("parent read failed before revoke");

  const revokeResponse = await handleShareRequest(
    await call("POST", `/api/reports/${finalReport.id}/shares/${share.id}/revoke`, { expectedRevision: await revisionOf("reports") }),
    environment, [finalReport.id, "shares", share.id, "revoke"], options,
  );
  await json(revokeResponse);

  const parentReadAfterRevoke = await handleParentReport(new Request(`https://tuition.example.invalid/api/parent/report/${share.token}`), environment.DB);
  if (parentReadAfterRevoke.status === 200) throw new Error("parent link still live after revoke");

  const nextResponse = await handleNextCurriculumRequest(
    await call("POST", `/api/enrolments/${acceptedEnrolment.id}/next`, {
      sourceReviewId: finalReviewId,
      curriculumId: "CUR-acp-c",
      curriculumVersionId: "CV-acp-c-v1",
      expectedRevisions: { enrolments: await revisionOf("enrolments"), reviews: await revisionOf("reviews") },
    }),
    environment, [acceptedEnrolment.id, "next"], options,
  );
  const nextBody = await json(nextResponse);
  const enrolmentB = nextBody.responses.find((item) => item.resource === "enrolments").patch.enrolments[0];
  if (!enrolmentB || enrolmentB.status !== "enrolled") throw new Error("next enrolment not created");

  const startBResponse = await handleLessonRequest(
    await call("POST", "/api/lessons/start", { enrolmentId: enrolmentB.id, expectedRevisions: { lessons: await revisionOf("lessons"), enrolments: await revisionOf("enrolments") } }),
    environment, ["start"], options,
  );
  const startBBody = await json(startBResponse);
  const lessonsForB = startBBody.responses.find((item) => item.resource === "lessons").patch.lessonSessions;
  if (lessonsForB.length !== 16) throw new Error("enrolment B lessons not scaffolded");

  return {
    studentId: student.id,
    guardianId: guardian.id,
    screeningId: screening.id,
    enrolmentAId: acceptedEnrolment.id,
    enrolmentBId: enrolmentB.id,
    midReviewId,
    finalReviewId,
    reportId: finalReport.id,
    shareId: share.id,
  };
}
