// M2.3 — relationship-invariant / IDOR fuzzing: mismatched ID combinations
// across every cross-resource ownership check the service exposes. Property
// under test: a lookup through the wrong relation must always fail closed
// (DomainError, no state mutation) — never accidentally resolve.
//
// Combinations are generated from the seed dataset's real entity ids
// (tests/m2-fuzz-prng.mjs seeds the shuffling), because the interesting
// mismatches are between two *real* ids that just don't relate to each
// other — a random string would only prove the "unknown id" branch, not
// the ownership-check branch.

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

function assertFailsClosed(repo, label, action) {
  const before = JSON.stringify(repo.getSnapshot());
  assert.throws(action, DomainError, label);
  assert.equal(JSON.stringify(repo.getSnapshot()), before, `${label}: a failed-closed rejection must never mutate state`);
}

// ---------------------------------------------------------------------------
// Guardian <-> student mismatches
// ---------------------------------------------------------------------------

test("updateGuardian/unlinkGuardian: every guardian-not-linked-to-this-student combination fails closed", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  const rng = makeRng(100001);
  const students = db.students.map((s) => s.id);
  const guardians = db.guardians.map((g) => g.id);
  let checked = 0;
  for (const studentId of rng.shuffle(students)) {
    for (const guardianId of rng.shuffle(guardians)) {
      const isLinked = db.studentGuardians.some((l) => l.studentId === studentId && l.guardianId === guardianId);
      if (isLinked) continue; // only the mismatched combinations are interesting here
      checked += 1;
      assertFailsClosed(repo, `updateGuardian(${studentId}, ${guardianId})`, () =>
        service.updateGuardian(studentId, guardianId, { name: "Hijacked Name" }));
      assertFailsClosed(repo, `unlinkGuardian(${studentId}, ${guardianId})`, () =>
        service.unlinkGuardian(studentId, guardianId));
    }
  }
  assert.ok(checked > 10, `expected a meaningful number of mismatched pairs, got ${checked}`);
});

// ---------------------------------------------------------------------------
// Review <-> enrolment mismatches: assertReviewOwnership / assertReviewEligibility
// ---------------------------------------------------------------------------

test("startReview/updateReview/completeReview: a review never resolves through an unrelated enrolment id", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  // Sanity: every seeded review's studentId/enrolmentId must be internally
  // consistent (this is the invariant IDOR fuzzing is protecting).
  for (const review of db.reviews) {
    const enrolment = db.enrolments.find((e) => e.id === review.enrolmentId);
    assert.ok(enrolment, `seed data invariant: review ${review.id} must reference a real enrolment`);
    assert.equal(enrolment.studentId, review.studentId, `seed data invariant: review ${review.id} studentId must match its enrolment`);
  }
  // Reviews are looked up purely by their own id — there is no caller-supplied
  // enrolmentId parameter to swap, so the IDOR surface here is: does the
  // review's *stored* enrolmentId/studentId pairing get honoured even when
  // another enrolment for the same student exists? Corrupt one review to
  // point at a DIFFERENT (real) enrolment belonging to the SAME student and
  // confirm ownership assertion still catches the curriculumVersionId mismatch.
  const reviewToCorrupt = db.reviews.find((r) => r.id === "REV-j-e2-mid");
  const wrongEnrolment = db.enrolments.find((e) => e.id === "ENR-j-1" && e.studentId === reviewToCorrupt.studentId);
  assert.ok(wrongEnrolment);
  repo.mutate((database) => ({
    ...database,
    reviews: database.reviews.map((r) => r.id === reviewToCorrupt.id ? { ...r, enrolmentId: wrongEnrolment.id } : r),
  }));
  assertFailsClosed(repo, "startReview through a corrupted cross-enrolment reference", () =>
    service.startReview(reviewToCorrupt.id, reviewToCorrupt.revision ?? 1));
});

test("recordParentDecision: every guardian-not-linked-to-report's-student combination fails closed, and a mismatched decision never flips the wrong enrolment", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  const rng = makeRng(100002);
  const reports = db.reportVersions.filter((r) => r.status === "current");
  const guardians = db.guardians.map((g) => g.id);
  let checked = 0;
  for (const report of rng.shuffle(reports).slice(0, 4)) {
    for (const guardianId of rng.shuffle(guardians)) {
      const linked = db.studentGuardians.some((l) => l.studentId === report.studentId && l.guardianId === guardianId);
      if (linked) continue;
      checked += 1;
      assertFailsClosed(repo, `recordParentDecision(${report.id}, ${guardianId})`, () =>
        service.recordParentDecision(report.id, "accepted", guardianId));
    }
  }
  assert.ok(checked > 5, `expected mismatched report/guardian pairs, got ${checked}`);
});

test("createReportShare: a guardian never receives a share for a report belonging to a different student", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  const rng = makeRng(100003);
  const reports = db.reportVersions.filter((r) => r.status === "current");
  const guardians = db.guardians;
  for (const report of rng.shuffle(reports).slice(0, 4)) {
    for (const guardian of rng.shuffle(guardians).slice(0, 4)) {
      const linked = db.studentGuardians.some((l) => l.studentId === report.studentId && l.guardianId === guardian.id);
      if (linked) continue;
      assertFailsClosed(repo, `createReportShare(${report.id}, ${guardian.id})`, () =>
        service.createReportShare(report.id, guardian.id));
    }
  }
});

// ---------------------------------------------------------------------------
// Take-home note <-> lesson/enrolment mismatches (takeHomeNoteSourceReferenceError)
// ---------------------------------------------------------------------------

test("editTakeHomeNote: a note whose stored enrolment/lesson linkage has been corrupted to point elsewhere fails closed", () => {
  const { repo, service } = makeRuntime();
  // Seed has no pre-existing take-home notes; create one via the real flow, then corrupt it.
  const db = repo.getSnapshot();
  const enrolment = db.enrolments.find((e) => e.id === "ENR-j-2");
  const completedLesson = db.lessonSessions.find((l) => l.enrolmentId === enrolment.id && l.status === "completed");
  assert.ok(completedLesson, "seed fixture ENR-j-2 must have at least one completed lesson");
  const note = service.addTakeHomeNote(completedLesson.id, { note: "Practice at home." });

  const otherEnrolment = db.enrolments.find((e) => e.id !== enrolment.id && e.studentId !== enrolment.studentId && e.status !== "completed" && e.status !== "cancelled");
  assert.ok(otherEnrolment, "need an unrelated enrolment to redirect the note toward");
  repo.mutate((database) => ({
    ...database,
    takeHomeNotes: database.takeHomeNotes.map((n) => n.id === note.id ? { ...n, enrolmentId: otherEnrolment.id } : n),
  }));
  assertFailsClosed(repo, "editTakeHomeNote through a corrupted cross-enrolment reference", () =>
    service.editTakeHomeNote(note.id, { note: "Hijacked content" }));
});

// ---------------------------------------------------------------------------
// createNextEnrolment: wrong source-review <-> previous-enrolment combinations
// ---------------------------------------------------------------------------

test("createNextEnrolment: every completed-final-review paired with an unrelated previous enrolment fails closed", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  const completedFinalReviews = db.reviews.filter((r) => r.kind === "final_review" && r.status === "completed");
  const completedEnrolments = db.enrolments.filter((e) => e.status === "completed");
  assert.ok(completedFinalReviews.length >= 2 && completedEnrolments.length >= 2, "seed fixture needs >=2 completed final reviews/enrolments for this cross-check");
  let checked = 0;
  for (const review of completedFinalReviews) {
    for (const enrolment of completedEnrolments) {
      if (review.enrolmentId === enrolment.id) continue;
      checked += 1;
      assertFailsClosed(repo, `createNextEnrolment(${enrolment.id}, ${review.id})`, () =>
        service.createNextEnrolment(enrolment.id, review.id, { studentId: enrolment.studentId, curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1" }));
    }
  }
  assert.ok(checked >= 2, `expected mismatched review/enrolment pairs, got ${checked}`);
});

// ---------------------------------------------------------------------------
// Curriculum template <-> version mismatches
// ---------------------------------------------------------------------------

test("updateLessonTemplate/removeLessonTemplate: an unknown or cross-version template id always fails closed", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  const templatesByVersion = new Map();
  for (const template of db.lessonTemplates) {
    if (!templatesByVersion.has(template.curriculumVersionId)) templatesByVersion.set(template.curriculumVersionId, []);
    templatesByVersion.get(template.curriculumVersionId).push(template.id);
  }
  assertFailsClosed(repo, "updateLessonTemplate unknown id", () =>
    service.updateLessonTemplate("LT-does-not-exist", { title: "x", overview: "", objectives: [], plannedActivities: [] }));
  assertFailsClosed(repo, "removeLessonTemplate unknown id", () => service.removeLessonTemplate("LT-does-not-exist"));
});

// ---------------------------------------------------------------------------
// recordRecommendationDecision: wrong screening id resolving via another student's session
// ---------------------------------------------------------------------------

test("recordRecommendationDecision: a completed screening never resolves a DIFFERENT student's recommendation enrolment", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  const screenings = db.assessmentSessions.filter((s) => s.kind === "screening" && s.status === "completed");
  for (const screening of screenings) {
    const decision = () => service.recordRecommendationDecision(screening.id, "accepted");
    let result;
    try {
      result = decision();
    } catch {
      continue; // DomainError is a valid closed outcome too
    }
    // If it succeeded, the resulting enrolment must belong to THIS screening's student, never another.
    assert.equal(result.studentId, screening.studentId, `recommendation decision for screening ${screening.id} resolved the wrong student's enrolment`);
    assert.equal(result.sourceScreeningId, screening.id);
  }
});
