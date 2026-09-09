import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { DomainError, EduTrackService } from "../app/services/edu-track-service.ts";
import { getEnrolmentProgress } from "../app/data/progress.ts";

function readyRuntime() {
  const database = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(database));
  return { repository, service: new EduTrackService(repository, "STF-tan") };
}

test("final review closes a ready enrolment and publishes a pinned report snapshot", () => {
  const { repository, service } = readyRuntime();
  const review = repository.reviewById("REV-r-e1-final");
  assert.ok(review);

  const sessionId = service.startReview(review.id, review.revision ?? 1);
  const started = repository.reviewById(review.id);
  assert.equal(started?.status, "in_progress");
  assert.equal(started?.curriculumVersionId, "CV-fdp-b-v2");
  assert.equal(started?.sessionId, sessionId);

  const revision = started?.revision ?? 0;
  service.updateReview(review.id, {
    scores: ["80", "82", "78", "84"],
    observations: "Independent responses were consistent across the final lessons.",
    outcome: "completed",
    recommendation: "Continue with the next curriculum when T7 is started.",
    expectedRevision: revision,
  });
  const draft = repository.reviewById(review.id);
  assert.equal(draft?.revision, revision + 1);
  assert.equal(repository.assessmentSessionById(sessionId)?.draftScores?.length, 4);

  service.completeReview(review.id, ["80", "82", "78", "84"], "Independent responses were consistent across the final lessons.", {
    outcome: "completed",
    recommendation: "Continue with the next curriculum when T7 is started.",
    expectedRevision: draft?.revision,
  });

  const after = repository.getSnapshot();
  const completedReview = after.reviews.find((item) => item.id === review.id);
  const completedEnrolment = after.enrolments.find((item) => item.id === "ENR-r-1");
  const report = after.reportVersions.find((item) => item.reviewId === review.id && item.status === "current");
  assert.equal(completedReview?.status, "completed");
  assert.equal(completedReview?.reportVersionId, report?.id);
  assert.equal(completedEnrolment?.status, "completed");
  assert.ok(completedEnrolment?.completedAt);
  assert.equal(report?.curriculumVersionId, "CV-fdp-b-v2");
  assert.equal(report?.reviewId, review.id);
  assert.equal(report?.lessonsCompleted, 12);
  assert.equal(report?.lessonsTotal, 12);
  assert.equal(getEnrolmentProgress(after, completedEnrolment).journeyStage, "COMPLETED");

  const reportCount = after.reportVersions.length;
  service.completeReview(review.id, ["20", "20", "20", "20"], "Must not overwrite history.", { outcome: "completed", recommendation: null, expectedRevision: completedReview?.revision ?? 1 });
  assert.equal(repository.getSnapshot().reportVersions.length, reportCount);
  assert.equal(repository.reviewById(review.id)?.reportVersionId, report?.id);
});

test("generic enrolment updates cannot complete an enrolment", () => {
  const { service } = readyRuntime();
  assert.throws(
    () => service.updateEnrolment("ENR-r-1", { status: "completed" }),
    (error) => error instanceof DomainError && /Curriculum Review/.test(error.message),
  );
});

test("review draft updates reject stale revisions and foreign ownership", () => {
  const { repository, service } = readyRuntime();
  const review = repository.reviewById("REV-r-e1-final");
  assert.ok(review);
  service.startReview(review.id, review.revision ?? 1);
  const started = repository.reviewById(review.id);
  assert.ok(started);

  assert.throws(
    () => service.updateReview(review.id, {
      scores: ["80", "80", "80", "80"],
      observations: "stale",
      outcome: "completed",
      recommendation: null,
      expectedRevision: started.revision - 1,
    }),
    /revision is stale/,
  );

  repository.replaceSnapshot({
    ...repository.getSnapshot(),
    reviews: repository.getSnapshot().reviews.map((item) => item.id === review.id ? { ...item, studentId: "STU-0001" } : item),
  });
  assert.throws(() => service.startReview(review.id, started.revision), /student enrolment ownership/);
});

test("review creation uses the derived readiness rule and does not require take-home completion", () => {
  const { repository, service } = readyRuntime();
  const ready = repository.reviewById("REV-r-e1-final");
  assert.ok(ready);
  service.startReview(ready.id, ready.revision ?? 1);

  repository.replaceSnapshot({
    ...repository.getSnapshot(),
    reviews: [...repository.getSnapshot().reviews, {
      id: "REV-j-e2-final-t6",
      enrolmentId: "ENR-j-2",
      studentId: "STU-0001",
      kind: "final_review",
      status: "due",
      sessionId: null,
      dueAfterLessonOrder: 12,
    }],
  });
  assert.throws(() => service.startReview("REV-j-e2-final-t6", 1), /not ready/);

  const noTakeHome = repository.getSnapshot().takeHomeNotes.filter((item) => item.enrolmentId === "ENR-r-1");
  assert.equal(noTakeHome.length, 0);
});

test("review completion requires an in-progress review and an explicit revision", () => {
  const { repository, service } = readyRuntime();
  const before = repository.getSnapshot();
  assert.throws(
    () => service.completeReview("REV-r-e1-final", ["80", "80", "80", "80"], "No session", { outcome: "completed", recommendation: null }),
    /revision is invalid/,
  );
  assert.deepEqual(repository.getSnapshot(), before);
  assert.throws(
    () => service.completeReview("REV-r-e1-final", ["80", "80", "80", "80"], "Due review", { outcome: "completed", recommendation: null, expectedRevision: 1 }),
    /must be in progress/,
  );
  assert.equal(repository.reviewById("REV-r-e1-final")?.status, "due");
});

test("due review with a draft session cannot bypass the start transition", () => {
  const { repository, service } = readyRuntime();
  service.startReview("REV-r-e1-final", 1);
  const started = repository.reviewById("REV-r-e1-final");
  assert.ok(started?.sessionId);
  repository.replaceSnapshot({
    ...repository.getSnapshot(),
    reviews: repository.getSnapshot().reviews.map((review) => review.id === started.id ? { ...review, status: "due" } : review),
  });
  assert.throws(
    () => service.completeReview(started.id, ["80", "80", "80", "80"], "Must not bypass start", { outcome: "completed", recommendation: null, expectedRevision: started.revision }),
    /must be in progress/,
  );
  assert.equal(repository.enrolmentById("ENR-r-1")?.status, "in_progress");
});

test("exact lesson-set readiness rejects a same-sized foreign or duplicate set", () => {
  const { repository, service } = readyRuntime();
  const snapshot = repository.getSnapshot();
  const enrolmentLessons = snapshot.lessonSessions.filter((lesson) => lesson.enrolmentId === "ENR-r-1");
  repository.replaceSnapshot({
    ...snapshot,
    lessonSessions: snapshot.lessonSessions.map((lesson) => lesson.id === enrolmentLessons[0].id
      ? { ...lesson, lessonTemplateId: enrolmentLessons[1].lessonTemplateId }
      : lesson),
  });
  assert.throws(() => service.startReview("REV-r-e1-final", 1), /not ready/);
});

test("completion uses the submitted outcome and recommendation without requiring save", () => {
  const { repository, service } = readyRuntime();
  service.startReview("REV-r-e1-final", 1);
  const started = repository.reviewById("REV-r-e1-final");
  assert.ok(started);
  service.completeReview("REV-r-e1-final", ["80", "82", "78", "84"], "Current final observations", {
    outcome: "needs_support",
    recommendation: "Keep practising independent sentence formation.",
    expectedRevision: started.revision,
  });
  const completed = repository.reviewById("REV-r-e1-final");
  const report = repository.getSnapshot().reportVersions.find((item) => item.reviewId === "REV-r-e1-final" && item.status === "current");
  assert.equal(completed?.outcome, "needs_support");
  assert.equal(completed?.recommendation, "Keep practising independent sentence formation.");
  assert.equal(report?.reviewOutcome, "needs_support");
  assert.equal(report?.recommendation, "Keep practising independent sentence formation.");
  assert.equal(report?.teacherSummary, "Current final observations");
});

test("review recommendation rejects non-string values instead of coercing them", () => {
  const { repository, service } = readyRuntime();
  service.startReview("REV-r-e1-final", 1);
  const started = repository.reviewById("REV-r-e1-final");
  assert.ok(started);
  for (const recommendation of [42, {}, [], true]) {
    assert.throws(
      () => service.updateReview("REV-r-e1-final", { scores: ["80", "80", "80", "80"], observations: "Draft", outcome: "progressing", recommendation, expectedRevision: started.revision }),
      /recommendation must be a string/,
    );
  }
  assert.equal(repository.reviewById("REV-r-e1-final")?.revision, started.revision);
});

test("review narrative bounds reject oversized values without truncation", () => {
  const { repository, service } = readyRuntime();
  service.startReview("REV-r-e1-final", 1);
  const started = repository.reviewById("REV-r-e1-final");
  assert.ok(started);
  assert.throws(
    () => service.updateReview("REV-r-e1-final", { scores: ["80", "80", "80", "80"], observations: "x".repeat(6001), outcome: "progressing", recommendation: null, expectedRevision: started.revision }),
    /6000/,
  );
  assert.throws(
    () => service.updateReview("REV-r-e1-final", { scores: ["80", "80", "80", "80"], observations: "Draft", outcome: "progressing", recommendation: "x".repeat(1201), expectedRevision: started.revision }),
    /1200/,
  );
  assert.equal(repository.reviewById("REV-r-e1-final")?.revision, started.revision);
});

test("demo parent shares use the same active predicate for viewing and decisions", () => {
  const { repository, service } = readyRuntime();
  repository.replaceSnapshot({
    ...repository.getSnapshot(),
    reportShares: repository.getSnapshot().reportShares.map((share) => share.id === "SHR-j-mid" ? { ...share, expiresAt: "2020-01-01T00:00:00.000Z" } : share),
  });
  const before = repository.getSnapshot();
  assert.throws(() => service.markShareViewed("share-token-j-mid"), /not active/);
  assert.deepEqual(repository.getSnapshot().reportShares.find((share) => share.id === "SHR-j-mid"), before.reportShares.find((share) => share.id === "SHR-j-mid"));
  repository.replaceSnapshot({
    ...repository.getSnapshot(),
    reportShares: repository.getSnapshot().reportShares.map((share) => share.id === "SHR-m-scr" ? { ...share, status: "revoked" } : share),
  });
  assert.throws(() => service.markShareViewed("share-token-m-scr"), /not active/);
});
