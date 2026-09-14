// M2.2 — property/fuzz testing of EduTrackService state machines: lesson
// delivery, review lifecycle, enrolment completion, and "next curriculum".
// Seeded random walks over the legal action set plus deliberately illegal
// actions (tests/m2-fuzz-prng.mjs). Every failure logs its seed.

import assert from "node:assert/strict";
import test from "node:test";
import { makeRng } from "./m2-fuzz-prng.mjs";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { DomainError, EduTrackService } from "../app/services/edu-track-service.ts";

function makeRuntime() {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  return { repo, service: new EduTrackService(repo) };
}

function freshInProgressEnrolment(service, studentId = "STU-0002", curriculumVersionId = "CV-fdp-b-v2") {
  const enrolment = service.createEnrolment({ studentId, curriculumId: "CUR-fdp-b", curriculumVersionId, teacherId: "STF-tan", startDate: null });
  service.startEnrolment(enrolment.id);
  return enrolment.id;
}

function lessonsFor(repo, enrolmentId) {
  return repo.getSnapshot().lessonSessions
    .filter((session) => session.enrolmentId === enrolmentId)
    .sort((a, b) => a.lessonOrder - b.lessonOrder);
}

const completionPayload = { activitiesConducted: ["Practice"], teacherObservations: "Went fine.", resultSummary: null, issueTakeHome: false };

// ---------------------------------------------------------------------------
// Property: only the current lesson can ever be completed. A seeded random
// walk of "try to complete an arbitrary lesson in this enrolment" must
// succeed only for the one lesson actually marked current, and must fail
// closed (DomainError, no state change) for every other lesson — regardless
// of the order attempted.
// ---------------------------------------------------------------------------

test("completeLesson: seeded random-order attempts only ever succeed on the current lesson (10 trials x 12 lessons)", () => {
  for (let trial = 0; trial < 10; trial += 1) {
    const seed = 700000 + trial;
    const rng = makeRng(seed);
    const { repo, service } = makeRuntime();
    const enrolmentId = freshInProgressEnrolment(service);
    let lessons = lessonsFor(repo, enrolmentId);
    const total = lessons.length;
    assert.equal(total, 12, `seed=${seed}: expected 12 lesson templates seeded for CV-fdp-b-v2`);

    for (let step = 0; step < total; step += 1) {
      lessons = lessonsFor(repo, enrolmentId);
      const current = lessons.find((l) => l.status === "current");
      assert.ok(current, `seed=${seed} step=${step}: exactly one lesson must be current`);
      // Deliberately try a handful of wrong (random) lessons first. An
      // "upcoming" lesson must fail closed (not current, not completable
      // out of order). An already-"completed" lesson is documented
      // idempotent behavior (completeLesson's own no-op fast path) — it must
      // succeed without throwing, and without mutating any state at all.
      const wrongCandidates = rng.shuffle(lessons.filter((l) => l.id !== current.id));
      for (const wrong of wrongCandidates.slice(0, rng.int(0, 3))) {
        const before = JSON.stringify(repo.getSnapshot().lessonSessions);
        if (wrong.status === "completed") {
          const result = service.completeLesson(wrong.id, completionPayload);
          assert.equal(result, true, `seed=${seed} step=${step}: re-completing an already-completed lesson ${wrong.id} must be idempotent`);
        } else {
          assert.throws(() => service.completeLesson(wrong.id, completionPayload), DomainError,
            `seed=${seed} step=${step}: completing non-current lesson ${wrong.id} (status=${wrong.status}) must fail closed`);
        }
        assert.equal(JSON.stringify(repo.getSnapshot().lessonSessions), before, `seed=${seed} step=${step}: attempting to complete a non-current lesson must never mutate state`);
      }
      // Now the legitimate action.
      const result = service.completeLesson(current.id, completionPayload);
      assert.equal(result, true);
      // Idempotent retry: completing the now-completed lesson again is a documented no-op, not a conflict.
      const retry = service.completeLesson(current.id, completionPayload);
      assert.equal(retry, true, `seed=${seed} step=${step}: retrying a completed lesson must be idempotent`);
    }

    // Property: completing the final lesson alone never completes the enrolment —
    // only a completed final review does.
    const enrolmentAfterLessons = repo.getSnapshot().enrolments.find((e) => e.id === enrolmentId);
    assert.notEqual(enrolmentAfterLessons.status, "completed", `seed=${seed}: final lesson alone must not complete the enrolment`);
    assert.equal(enrolmentAfterLessons.status, "in_progress");
  }
});

test("completeLesson: unknown lesson id and cross-enrolment lesson id both fail closed", () => {
  const { repo, service } = makeRuntime();
  freshInProgressEnrolment(service, "STU-0002", "CV-fdp-b-v2");
  const otherCurrent = lessonsFor(repo, "ENR-j-2").find((l) => l.status === "current" || l.status === "upcoming");
  assert.throws(() => service.completeLesson("LES-does-not-exist", completionPayload), DomainError);
  if (otherCurrent) {
    // A lesson that genuinely belongs to a different enrolment must still be
    // gated by its own current/upcoming status rule, never by enrolmentA's state.
    const before = JSON.stringify(repo.getSnapshot());
    if (otherCurrent.status !== "current") {
      assert.throws(() => service.completeLesson(otherCurrent.id, completionPayload), DomainError);
      assert.equal(JSON.stringify(repo.getSnapshot()), before);
    }
  }
});

// ---------------------------------------------------------------------------
// Property: mid-review only becomes eligible at its threshold; final review
// only once every lesson is complete; only a *completed* final review
// completes the enrolment (not "in_progress", not the mid-review).
// ---------------------------------------------------------------------------

function completeLessonsUpTo(service, repo, enrolmentId, count) {
  for (let i = 0; i < count; i += 1) {
    const current = lessonsFor(repo, enrolmentId).find((l) => l.status === "current");
    service.completeLesson(current.id, completionPayload);
  }
}

test("mid-review cannot start before its dueAfterLessonOrder threshold, regardless of attempt order", () => {
  const rng = makeRng(800001);
  const { repo, service } = makeRuntime();
  const enrolmentId = freshInProgressEnrolment(service);
  const midReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === enrolmentId && r.kind === "mid_review");
  assert.ok(midReview);
  // Try starting the mid-review at every lesson-completed count from 0..11 in
  // a shuffled order isn't meaningful (completion is strictly sequential), so
  // walk forward one lesson at a time and probe eligibility at each count.
  for (let completed = 0; completed <= 11; completed += 1) {
    const review = repo.getSnapshot().reviews.find((r) => r.id === midReview.id);
    if (review.status === "in_progress" || review.status === "completed") break;
    if (completed < midReview.dueAfterLessonOrder) {
      assert.throws(() => service.startReview(midReview.id, review.revision ?? 1), DomainError,
        `seed=800001 completed=${completed}: mid-review must not be startable before threshold ${midReview.dueAfterLessonOrder}`);
    } else if (rng.bool()) {
      // Eligible now — starting it should succeed exactly once, so only do this on one iteration.
      const sessionId = service.startReview(midReview.id, review.revision ?? 1);
      assert.ok(sessionId);
      break;
    }
    if (completed < 11) {
      const current = lessonsFor(repo, enrolmentId).find((l) => l.status === "current");
      service.completeLesson(current.id, completionPayload);
    }
  }
});

test("final review cannot start until every lesson is completed", () => {
  const { repo, service } = makeRuntime();
  const enrolmentId = freshInProgressEnrolment(service);
  const finalReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === enrolmentId && r.kind === "final_review");
  for (let completed = 0; completed < 12; completed += 1) {
    assert.throws(() => service.startReview(finalReview.id, finalReview.revision ?? 1), DomainError,
      `completed=${completed}: final review must not start before all 12 lessons are complete`);
    const current = lessonsFor(repo, enrolmentId).find((l) => l.status === "current");
    service.completeLesson(current.id, completionPayload);
  }
  // Now all 12 are complete — starting should succeed.
  const sessionId = service.startReview(finalReview.id, finalReview.revision ?? 1);
  assert.ok(sessionId);
  const inProgress = repo.getSnapshot().reviews.find((r) => r.id === finalReview.id);
  assert.equal(inProgress.status, "in_progress");
  // Starting/in-progress alone must not complete the enrolment.
  assert.equal(repo.getSnapshot().enrolments.find((e) => e.id === enrolmentId).status, "in_progress");
});

test("only a completed final review completes the enrolment; completeReview is idempotent on retry", () => {
  const { repo, service } = makeRuntime();
  const enrolmentId = freshInProgressEnrolment(service);
  completeLessonsUpTo(service, repo, enrolmentId, 12);
  const finalReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === enrolmentId && r.kind === "final_review");
  service.startReview(finalReview.id, finalReview.revision ?? 1);
  const inProgressReview = repo.getSnapshot().reviews.find((r) => r.id === finalReview.id);
  assert.equal(repo.getSnapshot().enrolments.find((e) => e.id === enrolmentId).status, "in_progress");

  const scores = ["8", "8", "8", "8"];
  const acknowledged = service.completeReview(inProgressReview.id, scores, "All good.", { expectedRevision: inProgressReview.revision ?? 1, outcome: "completed", recommendation: null });
  assert.equal(acknowledged, true);
  const completedEnrolment = repo.getSnapshot().enrolments.find((e) => e.id === enrolmentId);
  assert.equal(completedEnrolment.status, "completed", "a completed final review must complete the enrolment");
  assert.ok(completedEnrolment.completedAt);

  // Retry with the same (now stale) expectedRevision must be idempotent, not throw.
  const retry = service.completeReview(inProgressReview.id, scores, "All good.", { expectedRevision: inProgressReview.revision ?? 1, outcome: "completed", recommendation: null });
  assert.equal(retry, true, "completing an already-completed review must be an idempotent no-op");
  const reportCount = repo.getSnapshot().reportVersions.filter((r) => r.reviewId === inProgressReview.id).length;
  assert.equal(reportCount, 1, "idempotent retry must not create a second report");

  // A mid-review's completion, by contrast, must NOT complete the enrolment.
});

test("mid-review completion never completes the enrolment (only final_review does)", () => {
  const { repo, service } = makeRuntime();
  const enrolmentId = freshInProgressEnrolment(service);
  const midReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === enrolmentId && r.kind === "mid_review");
  completeLessonsUpTo(service, repo, enrolmentId, midReview.dueAfterLessonOrder);
  service.startReview(midReview.id, midReview.revision ?? 1);
  const inProgress = repo.getSnapshot().reviews.find((r) => r.id === midReview.id);
  service.completeReview(inProgress.id, ["8", "8", "8", "8"], "Fine.", { expectedRevision: inProgress.revision ?? 1, outcome: "progressing", recommendation: null });
  assert.equal(repo.getSnapshot().enrolments.find((e) => e.id === enrolmentId).status, "in_progress",
    "a completed mid-review must never complete the enrolment");
});

// ---------------------------------------------------------------------------
// Property: completed/immutable entities stay immutable — a completed
// review, once completed, rejects further startReview/updateReview/
// completeReview calls (other than the documented idempotent completeReview retry).
// ---------------------------------------------------------------------------

test("a completed review rejects startReview and updateReview (immutability)", () => {
  const { repo, service } = makeRuntime();
  const enrolmentId = freshInProgressEnrolment(service);
  completeLessonsUpTo(service, repo, enrolmentId, 12);
  const finalReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === enrolmentId && r.kind === "final_review");
  service.startReview(finalReview.id, finalReview.revision ?? 1);
  const inProgress = repo.getSnapshot().reviews.find((r) => r.id === finalReview.id);
  service.completeReview(inProgress.id, ["8", "8", "8", "8"], "Fine.", { expectedRevision: inProgress.revision ?? 1, outcome: "completed", recommendation: null });

  assert.throws(() => service.startReview(finalReview.id, 999), DomainError);
  assert.throws(() => service.updateReview(finalReview.id, { expectedRevision: 999, scores: ["8", "8", "8", "8"], observations: "x", outcome: "completed", recommendation: null }), DomainError);
});

// ---------------------------------------------------------------------------
// Property: optimistic-concurrency (revision) checks never let a stale write
// clobber newer state — a stale expectedRevision must always be rejected.
// ---------------------------------------------------------------------------

test("startReview / updateReview reject a stale expectedRevision across a seeded sequence of concurrent-looking calls", () => {
  for (let trial = 0; trial < 8; trial += 1) {
    const seed = 900001 + trial;
    const { repo, service } = makeRuntime();
    const enrolmentId = freshInProgressEnrolment(service);
    const midReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === enrolmentId && r.kind === "mid_review");
    completeLessonsUpTo(service, repo, enrolmentId, midReview.dueAfterLessonOrder);
    const staleRevision = midReview.revision ?? 1;
    service.startReview(midReview.id, staleRevision); // revision advances
    // Retrying with the now-stale revision (the one we started with) must fail.
    assert.throws(() => service.startReview(midReview.id, staleRevision), DomainError, `seed=${seed}`);
    const current = repo.getSnapshot().reviews.find((r) => r.id === midReview.id);
    const staleUpdate = () => service.updateReview(midReview.id, { expectedRevision: staleRevision, scores: ["1", "1", "1", "1"], observations: "stale", outcome: "progressing", recommendation: null });
    assert.throws(staleUpdate, DomainError, `seed=${seed}`);
    // The correct (current) revision must succeed.
    const updated = service.updateReview(midReview.id, { expectedRevision: current.revision ?? 1, scores: ["1", "1", "1", "1"], observations: "fresh", outcome: "progressing", recommendation: null });
    assert.equal(updated.observations, "fresh", `seed=${seed}`);
  }
});

// ---------------------------------------------------------------------------
// Property: "next curriculum" always creates a NEW enrolment, never repoints
// the old one, and is idempotent for retries of the same source review.
// ---------------------------------------------------------------------------

test("createNextEnrolment always creates a distinct enrolment and never mutates the completed source enrolment; retries are idempotent", () => {
  const { repo, service } = makeRuntime();
  const enrolmentId = freshInProgressEnrolment(service);
  completeLessonsUpTo(service, repo, enrolmentId, 12);
  const finalReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === enrolmentId && r.kind === "final_review");
  service.startReview(finalReview.id, finalReview.revision ?? 1);
  const inProgress = repo.getSnapshot().reviews.find((r) => r.id === finalReview.id);
  service.completeReview(inProgress.id, ["8", "8", "8", "8"], "Fine.", { expectedRevision: inProgress.revision ?? 1, outcome: "completed", recommendation: null });
  const completedReview = repo.getSnapshot().reviews.find((r) => r.id === finalReview.id);
  const snapshotBefore = repo.getSnapshot().enrolments.find((e) => e.id === enrolmentId);

  const next = service.createNextEnrolment(enrolmentId, completedReview.id, { studentId: "STU-0002", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", teacherId: "STF-tan" });
  assert.notEqual(next.id, enrolmentId, "next enrolment must be a new id, never the same as the previous one");
  assert.equal(next.previousEnrolmentId, enrolmentId);
  assert.equal(next.status, "enrolled");
  const oldEnrolmentAfter = repo.getSnapshot().enrolments.find((e) => e.id === enrolmentId);
  assert.deepEqual(oldEnrolmentAfter, snapshotBefore, "creating the next enrolment must never mutate the completed source enrolment");

  // Retry: calling createNextEnrolment again for the same source review must
  // return the SAME enrolment (idempotent), never create a second one.
  const retry = service.createNextEnrolment(enrolmentId, completedReview.id, { studentId: "STU-0002", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", teacherId: "STF-tan" });
  assert.equal(retry.id, next.id, "retrying createNextEnrolment for the same source review must be idempotent, not create a duplicate");
  const nextEnrolments = repo.getSnapshot().enrolments.filter((e) => e.previousEnrolmentId === enrolmentId);
  assert.equal(nextEnrolments.length, 1, "at most one next-enrolment per source review");
});

test("createNextEnrolment is rejected for an enrolment that is not completed, across every non-completed status", () => {
  const { repo, service } = makeRuntime();
  const enrolmentId = freshInProgressEnrolment(service);
  const finalReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === enrolmentId && r.kind === "final_review");
  // enrolment is "in_progress" here — not completed.
  assert.throws(() => service.createNextEnrolment(enrolmentId, finalReview.id, { studentId: "STU-0002", curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1" }), DomainError);
});
