import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { getEnrolmentProgress } from "../app/data/progress.ts";
import { getStudentPrimaryAction } from "../app/data/selectors.ts";
import { isReviewEligible, reviewLessonCounts } from "../app/lib/domain/lesson-set-integrity.ts";

// ---------------------------------------------------------------------------
// isReviewEligible / reviewLessonCounts — the single shared readiness rule
// ---------------------------------------------------------------------------

test("isReviewEligible: mid review only needs its own dueAfterLessonOrder milestone, not full completion", () => {
  const midReview = { kind: "mid_review", dueAfterLessonOrder: 6 };
  assert.equal(isReviewEligible({ completed: 5, total: 12 }, midReview), false);
  assert.equal(isReviewEligible({ completed: 6, total: 12 }, midReview), true);
  assert.equal(isReviewEligible({ completed: 12, total: 12 }, midReview), true);
});

test("isReviewEligible: final review needs every lesson completed", () => {
  const finalReview = { kind: "final_review", dueAfterLessonOrder: 12 };
  assert.equal(isReviewEligible({ completed: 11, total: 12 }, finalReview), false);
  assert.equal(isReviewEligible({ completed: 12, total: 12 }, finalReview), true);
});

test("isReviewEligible: an invalid/incomplete lesson set (total 0) is never eligible", () => {
  assert.equal(isReviewEligible({ completed: 0, total: 0 }, { kind: "mid_review", dueAfterLessonOrder: 6 }), false);
  assert.equal(isReviewEligible({ completed: 0, total: 0 }, { kind: "final_review", dueAfterLessonOrder: 12 }), false);
});

test("reviewLessonCounts: total collapses to 0 when the lesson set is not structurally exact", () => {
  assert.deepEqual(reviewLessonCounts({ valid: false, structurallyValid: true, lessons: [], expectedTotal: 12, completed: 6 }), { completed: 6, total: 0 });
  assert.deepEqual(reviewLessonCounts({ valid: true, structurallyValid: true, lessons: [], expectedTotal: 12, completed: 6 }), { completed: 6, total: 12 });
});

// ---------------------------------------------------------------------------
// Root-cause regression: mid-review readiness must not require full completion
// ---------------------------------------------------------------------------

test("mid-review readiness bug: ENR-j-2 is ready for its mid review at 6/12 lessons, not stuck at 'not ready'", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-j-2");
  assert.ok(enrolment);
  const progress = getEnrolmentProgress(database, enrolment);

  // Seed fact this regression pins down: 6 of 12 lessons complete, mid review due after lesson 6.
  assert.deepEqual(progress.lessonsProgress, { completed: 6, total: 12, percent: 50 });
  const midReview = progress.reviewProgress.find((item) => item.review.id === "REV-j-e2-mid");
  assert.ok(midReview);
  assert.equal(midReview.review.dueAfterLessonOrder, 6);
  assert.equal(midReview.review.status, "due");

  assert.equal(midReview.eligible, true, "mid review milestone (lesson 6) has been reached");
  assert.equal(progress.readyForReview, true);
  assert.equal(progress.nextPendingReview?.review.id, "REV-j-e2-mid");
  assert.equal(progress.journeyStage, "CURRICULUM_REVIEW");
});

test("a review is only ever eligible once its own milestone is reached, independent of sibling reviews", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-j-2");
  // Roll lesson 6 back to "current" so even the mid review's own milestone is not yet reached.
  const notYetDue = database.lessonSessions.map((session) =>
    session.enrolmentId === "ENR-j-2" && session.lessonOrder === 6 ? { ...session, status: "current" } : session,
  );
  const progress = getEnrolmentProgress({ ...database, lessonSessions: notYetDue }, enrolment);
  assert.deepEqual(progress.lessonsProgress, { completed: 5, total: 12, percent: 42 });
  const midReview = progress.reviewProgress.find((item) => item.review.id === "REV-j-e2-mid");
  assert.equal(midReview.eligible, false);
  assert.equal(progress.readyForReview, false);
  assert.equal(progress.journeyStage, "LESSON_DELIVERY");
});

test("edu-track-service assertReviewEligibility (authorization path) agrees with the UI readiness projection", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  // Starting the mid review must succeed now that the shared UI logic also reports it ready —
  // this is the same DomainError guard C1/C2 authorization relies on; it must stay in sync.
  assert.doesNotThrow(() => service.startReview("REV-j-e2-mid", 1));
});

// ---------------------------------------------------------------------------
// Requirement 2: mid-review completion returns the teacher to lesson delivery
// ---------------------------------------------------------------------------

test("after a mid review completes, the enrolment still exposes a current lesson to continue delivery to", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-j-2");
  const completedMid = database.reviews.map((review) =>
    review.id === "REV-j-e2-mid" ? { ...review, status: "completed", completedAt: "2026-08-20T09:00:00.000Z" } : review,
  );
  const progress = getEnrolmentProgress({ ...database, reviews: completedMid }, enrolment);
  assert.equal(progress.enrolment.status, "in_progress");
  assert.ok(progress.currentLesson, "a current lesson session remains available to continue delivery to");
  assert.equal(progress.currentLesson.lessonOrder, 7);
});

// ---------------------------------------------------------------------------
// Requirement 5: Student360 primary action across every journey stage
// ---------------------------------------------------------------------------

test("primary action: no screening yet -> start_screening", () => {
  const database = buildSeedDatabase();
  const action = getStudentPrimaryAction(database, "STU-0003");
  assert.equal(action.kind, "start_screening");
});

test("primary action: a draft screening in progress -> continue_screening", () => {
  const database = buildSeedDatabase();
  const draft = {
    id: "SES-t8-draft",
    studentId: "STU-0003",
    enrolmentId: null,
    kind: "screening",
    status: "draft",
    assessmentVersionId: database.assessmentVersions[0].id,
    rubricVersionId: database.rubricVersions[0].id,
    teacherId: "STF-tan",
    criterionResults: [],
    overallScore: null,
    tierResult: null,
    recommendationCurriculumVersionId: null,
    observations: "",
    draftScores: null,
    completedAt: null,
    createdAt: "2026-08-21T09:00:00.000Z",
    updatedAt: "2026-08-21T09:00:00.000Z",
  };
  const action = getStudentPrimaryAction({ ...database, assessmentSessions: [...database.assessmentSessions, draft] }, "STU-0003");
  assert.equal(action.kind, "continue_screening");
  assert.equal(action.href, "/students/STU-0003/screenings/SES-t8-draft");
});

test("primary action: recommendation awaiting a parent decision -> awaiting_parent_decision", () => {
  const database = buildSeedDatabase();
  const action = getStudentPrimaryAction(database, "STU-0002");
  assert.equal(action.kind, "awaiting_parent_decision");
  assert.ok(action.href?.startsWith("/reports/"));
});

test("primary action: parent accepted, delivery not started -> start_curriculum", () => {
  const database = buildSeedDatabase();
  const action = getStudentPrimaryAction(database, "STU-0004");
  assert.equal(action.kind, "start_curriculum");
  assert.equal(action.enrolmentId, "ENR-k-2");
});

test("primary action: in-progress delivery, no review milestone reached yet -> continue_lesson", () => {
  const database = buildSeedDatabase();
  const early = database.lessonSessions.map((session) =>
    session.enrolmentId === "ENR-j-2" && ["ENR-j-2-LES-01", "ENR-j-2-LES-02", "ENR-j-2-LES-03"].includes(session.id)
      ? session
      : session.enrolmentId === "ENR-j-2"
        ? { ...session, status: session.lessonOrder === 4 ? "current" : "upcoming" }
        : session,
  );
  const action = getStudentPrimaryAction({ ...database, lessonSessions: early }, "STU-0001");
  assert.equal(action.kind, "continue_lesson");
  assert.equal(action.href, "/students/STU-0001/enrolments/ENR-j-2/lessons/ENR-j-2-LES-04");
});

test("primary action: mid-review milestone reached -> start_mid_review (takes priority over continuing lessons)", () => {
  const database = buildSeedDatabase();
  const action = getStudentPrimaryAction(database, "STU-0001");
  assert.equal(action.kind, "start_mid_review");
  assert.equal(action.href, "/students/STU-0001/reviews/REV-j-e2-mid");
});

test("primary action: mid review already being conducted -> continue_mid_review", () => {
  const database = buildSeedDatabase();
  const inProgress = database.reviews.map((review) => (review.id === "REV-j-e2-mid" ? { ...review, status: "in_progress" } : review));
  const action = getStudentPrimaryAction({ ...database, reviews: inProgress }, "STU-0001");
  assert.equal(action.kind, "continue_mid_review");
});

test("primary action: mid review completed, more lessons remain -> continue_lesson (Continue Lessons)", () => {
  const database = buildSeedDatabase();
  const completedMid = database.reviews.map((review) =>
    review.id === "REV-j-e2-mid" ? { ...review, status: "completed", completedAt: "2026-08-20T09:00:00.000Z" } : review,
  );
  const action = getStudentPrimaryAction({ ...database, reviews: completedMid }, "STU-0001");
  assert.equal(action.kind, "continue_lesson");
});

test("primary action: final lesson completed, final review milestone reached -> start_final_review", () => {
  const database = buildSeedDatabase();
  const action = getStudentPrimaryAction(database, "STU-0005");
  assert.equal(action.kind, "start_final_review");
  assert.equal(action.href, "/students/STU-0005/reviews/REV-r-e1-final");
});

test("primary action: final review already being conducted -> continue_final_review", () => {
  const database = buildSeedDatabase();
  const inProgress = database.reviews.map((review) => (review.id === "REV-r-e1-final" ? { ...review, status: "in_progress" } : review));
  const action = getStudentPrimaryAction({ ...database, reviews: inProgress }, "STU-0005");
  assert.equal(action.kind, "continue_final_review");
});

test("primary action: curriculum completed with a report and nothing queued -> start_next_curriculum", async () => {
  const seed = buildSeedDatabase();
  const isolated = { ...seed, enrolments: seed.enrolments.filter((item) => item.id !== "ENR-j-2" && item.id !== "ENR-j-3") };
  const action = getStudentPrimaryAction(isolated, "STU-0001");
  assert.equal(action.kind, "start_next_curriculum");
  assert.equal(action.href, "/students/STU-0001/reviews/REV-j-e1-final");
});

test("primary action: once the next curriculum is created, the journey loops back to start_curriculum", async () => {
  const seed = buildSeedDatabase();
  const isolated = { ...seed, enrolments: seed.enrolments.filter((item) => item.id !== "ENR-j-2" && item.id !== "ENR-j-3") };
  const repository = new EduTrackRepository(new MemoryStorageAdapter(isolated));
  const service = new EduTrackService(repository, "STF-tan");
  const next = await service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", { curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1" });

  const action = getStudentPrimaryAction(repository.getSnapshot(), "STU-0001");
  assert.equal(action.kind, "start_curriculum");
  assert.equal(action.enrolmentId, next.id);
});

test("primary action: full journey walk-through in order matches the requested sequence", async () => {
  const seed = buildSeedDatabase();
  const isolated = { ...seed, enrolments: seed.enrolments.filter((item) => item.id !== "ENR-j-2" && item.id !== "ENR-j-3") };
  const repository = new EduTrackRepository(new MemoryStorageAdapter(isolated));
  const service = new EduTrackService(repository, "STF-tan");

  assert.equal(getStudentPrimaryAction(repository.getSnapshot(), "STU-0001").kind, "start_next_curriculum");

  const next = await service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", { curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1" });
  assert.equal(getStudentPrimaryAction(repository.getSnapshot(), "STU-0001").kind, "start_curriculum");

  await service.startEnrolment(next.id);
  const afterStart = getStudentPrimaryAction(repository.getSnapshot(), "STU-0001");
  assert.equal(afterStart.kind, "continue_lesson");
});

test("primary action degrades to none rather than throwing when nothing is actionable", () => {
  const database = buildSeedDatabase();
  const noRecommendationReport = { ...database, reportVersions: database.reportVersions.filter((item) => item.sessionId !== "SES-m-screening") };
  const action = getStudentPrimaryAction(noRecommendationReport, "STU-0002");
  assert.equal(action.kind, "none");
});

// ---------------------------------------------------------------------------
// C1 scoping: primary-action derivation only reads the already-scoped snapshot
// ---------------------------------------------------------------------------

test("getStudentPrimaryAction takes no repository/service argument — it cannot re-query beyond the scoped snapshot it is handed", () => {
  assert.equal(getStudentPrimaryAction.length, 2);
});
