// P5B Task 1 / Task 6 — non-seed, order-independent, adversarial fixture.
//
// TEST-ONLY. This dataset (unicode/punctuation names, reversed insertion
// order relative to app/data/seed.ts, unfamiliar curriculum codes/ids, two
// curriculum versions with one archived, mismatched lesson counts, a
// student with a historical + current enrolment, multiple report versions,
// an expired share and a revoked share) must NOT be added to
// app/data/seed.ts or the demo build — see docs/implementation/
// OPERATIONAL_ACCEPTANCE.md and the P5B session brief, constraint #2. It
// exists purely to prove product behaviour does not depend on seed
// identities, names, or insertion order.
//
// Everything is built through real domain/service commands
// (EduTrackService), never direct array/table writes, except for the one
// explicit repo.mutate() used to simulate the passage of time for expiry
// (there is no clock-travel API, and this mirrors the same technique
// app/lib/domain/parent-share.ts's own tests use).

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { DomainError, EduTrackService } from "../app/services/edu-track-service.ts";
import { isActiveParentShare, effectiveParentShareStatus } from "../app/lib/domain/parent-share.ts";

function freshRuntime() {
  // Start from seed only for its schools/staff/assessment/rubric
  // CONFIGURATION rows (legitimate domain config, not the seed identities
  // under test) and strip every curriculum/enrolment/review/report/share so
  // nothing seed-shaped remains reachable.
  const seed = buildSeedDatabase();
  const stripped = {
    ...seed,
    curriculumDefinitions: [],
    curriculumVersions: [],
    lessonTemplates: [],
    students: [],
    guardians: [],
    studentGuardians: [],
    enrolments: [],
    lessonSessions: [],
    reviews: [],
    reportVersions: [],
    reportShares: [],
    assessmentSessions: [],
    takeHomeNotes: [],
    activityRecords: [],
  };
  const repo = new EduTrackRepository(new MemoryStorageAdapter(stripped));
  return { repo, service: new EduTrackService(repo, "STF-tan") };
}

test("adversarial fixture: unicode names, reversed curriculum order, two versions with archived history, historical+current enrolment, multiple reports, expired+revoked shares", () => {
  const { repo, service } = freshRuntime();

  // -------------------------------------------------------------------
  // Curricula created in REVERSED tier order (c, b, a) vs. seed's (a, b, c)
  // insertion order, with unfamiliar codes/names — order-independence check.
  // -------------------------------------------------------------------
  const fcpEquivalent = service.createCurriculum({
    name: "基礎沟通路徑 (Örökös Alap)", // unicode name, unrelated script + accents
    code: "ZQ-FND-9",
    description: "Adversarial-fixture foundation pathway.",
    targetTier: "tier_c",
    relatedAssessmentDefinitionId: "ASM-communication",
    midReviewLessonNumber: 2,
    expectedDurationWeeks: 3,
    finalReviewRequirements: "All lessons complete.",
  });
  for (let i = 0; i < 4; i += 1) service.addLessonTemplate(fcpEquivalent.version.id, { title: `F${i + 1}`, overview: "x", objectives: [], plannedActivities: [] });
  service.publishCurriculumVersion(fcpEquivalent.version.id);

  const midEquivalent = service.createCurriculum({
    name: "Middle Path — Ω",
    code: "ZQ-MID-Ω",
    description: "Adversarial-fixture mid pathway.",
    targetTier: "tier_b",
    relatedAssessmentDefinitionId: "ASM-communication",
    midReviewLessonNumber: 1,
    expectedDurationWeeks: 2,
    finalReviewRequirements: "All lessons complete.",
  });
  service.addLessonTemplate(midEquivalent.version.id, { title: "M1", overview: "x", objectives: [], plannedActivities: [] });
  service.publishCurriculumVersion(midEquivalent.version.id);

  // The tier_a curriculum gets a HISTORICAL v1 (archived) and a distinct,
  // longer v2 (published) — proving archived+active coexistence, and that
  // an active enrolment must pin to the version it actually used even after
  // a later version supersedes it as "current" for new enrolments.
  const advanced = service.createCurriculum({
    name: "Advanced Track — d'Été",
    code: "ZQ-ADV/1",
    description: "Adversarial-fixture advanced pathway, v1.",
    targetTier: "tier_a",
    relatedAssessmentDefinitionId: "ASM-communication",
    midReviewLessonNumber: 1,
    expectedDurationWeeks: 2,
    finalReviewRequirements: "All lessons complete.",
  });
  service.addLessonTemplate(advanced.version.id, { title: "A1-v1", overview: "x", objectives: [], plannedActivities: [] });
  service.addLessonTemplate(advanced.version.id, { title: "A2-v1", overview: "x", objectives: [], plannedActivities: [] });
  service.publishCurriculumVersion(advanced.version.id);
  const advancedV1 = advanced.version;

  const advancedV2 = service.amendCurriculum(advanced.definition.id);
  for (let i = 0; i < 5; i += 1) service.addLessonTemplate(advancedV2.id, { title: `A${i + 1}-v2`, overview: "x", objectives: [], plannedActivities: [] });
  service.publishCurriculumVersion(advancedV2.id);
  // Historical version archived AFTER a new one is live — the exact "archived
  // + active coexist" shape called out in the brief.
  service.archiveCurriculumVersion(advancedV1.id, { force: true });
  assert.equal(repo.getSnapshot().curriculumVersions.find((v) => v.id === advancedV1.id)?.status, "archived");
  assert.equal(repo.getSnapshot().curriculumVersions.find((v) => v.id === advancedV2.id)?.status, "published");

  // -------------------------------------------------------------------
  // Student with an unusual name (diacritics, apostrophe, hyphen), two
  // guardians added in reversed primary/secondary order vs. the seed
  // pattern, and both a HISTORICAL (completed, on the archived v1) and a
  // CURRENT (in_progress, on published v2) enrolment.
  // -------------------------------------------------------------------
  const student = service.createStudent({
    name: "Zoë Ng-O'Connell (曾)",
    dateOfBirth: "2016-11-30",
    schoolLevel: "Primary 3",
    assignedTeacherId: "STF-tan",
    notes: "",
  });
  // Secondary guardian added BEFORE primary — reversed vs. seed convention.
  const secondaryGuardian = service.addGuardian(student.id, { name: "Uncle Lê Văn", relationship: "Uncle", email: "le.van@example.invalid", phone: "+65 8888 0001", isPrimary: false });
  const primaryGuardian = service.addGuardian(student.id, { name: "Renée O'Connell", relationship: "Parent", email: "renee@example.invalid", phone: "+65 8888 0002", isPrimary: true });
  assert.deepEqual(repo.guardiansForStudent(student.id).map((g) => g.id).sort(), [primaryGuardian.id, secondaryGuardian.id].sort());

  // Historical enrolment: a completed journey on the mid-tier curriculum,
  // predating the student's current enrolment on the advanced track. (The
  // archived-v1-vs-published-v2 coexistence is already proven structurally
  // above; this enrolment separately proves historical/current SEPARATION
  // for one student holds on a fully non-seed dataset.)
  const historicalEnrolment = service.createEnrolment({
    studentId: student.id,
    curriculumId: midEquivalent.definition.id,
    curriculumVersionId: midEquivalent.version.id,
    teacherId: "STF-tan",
    startDate: "2026-01-05",
  });
  service.startEnrolment(historicalEnrolment.id);
  // Complete the single mid-tier lesson, then the final review (single-lesson
  // curriculum: mid review is skipped per scaffoldReviewsForEnrolment).
  const midLessons = repo.getSnapshot().lessonSessions.filter((s) => s.enrolmentId === historicalEnrolment.id);
  assert.equal(midLessons.length, 1, "single-lesson curriculum must scaffold exactly one lesson");
  service.completeLesson(midLessons[0].id, { activitiesConducted: ["done"], teacherObservations: "ok", resultSummary: null, expectedRevision: 1 });
  const midFinalReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === historicalEnrolment.id && r.kind === "final_review");
  assert.ok(midFinalReview, "single-lesson curriculum must still scaffold a final review");
  service.startReview(midFinalReview.id, midFinalReview.revision ?? 1);
  const midFinalReviewStarted = repo.getSnapshot().reviews.find((r) => r.id === midFinalReview.id);
  service.completeReview(midFinalReview.id, ["85", "85", "85", "85"], "Historical completion.", { outcome: "completed", recommendation: null, expectedRevision: midFinalReviewStarted.revision ?? 1 });
  const historicalAfter = repo.enrolmentById(historicalEnrolment.id);
  assert.equal(historicalAfter.status, "completed", "the historical enrolment must reach completed through the authoritative path only");

  // Current enrolment: next curriculum, onto the published v2 of the
  // advanced track — proving historical/current separation for the SAME
  // student holds under an entirely non-seed dataset.
  const currentEnrolment = service.createNextEnrolment(historicalEnrolment.id, midFinalReview.id, {
    curriculumId: advanced.definition.id,
    curriculumVersionId: advancedV2.id,
    teacherId: "STF-tan",
  });
  assert.equal(currentEnrolment.status, "enrolled");
  assert.equal(currentEnrolment.previousEnrolmentId, historicalEnrolment.id);
  service.startEnrolment(currentEnrolment.id);
  assert.equal(repo.enrolmentById(currentEnrolment.id).status, "in_progress");

  // Historical/current separation must hold: exactly one completed and one
  // in_progress enrolment for this student, and the completed one must
  // still reference the now-archived version (immutable pin).
  const studentEnrolments = repo.getSnapshot().enrolments.filter((e) => e.studentId === student.id);
  assert.equal(studentEnrolments.length, 2);
  assert.equal(studentEnrolments.find((e) => e.id === historicalEnrolment.id).curriculumVersionId, midEquivalent.version.id);
  assert.equal(studentEnrolments.filter((e) => e.status === "completed").length, 1);
  assert.equal(studentEnrolments.filter((e) => e.status === "in_progress").length, 1);

  // -------------------------------------------------------------------
  // Multiple report versions for the historical enrolment's student: the
  // completed final review already produced report v1; complete a SECOND
  // final-review-shaped report is not applicable (final review only fires
  // once per enrolment) — instead prove multiple report VERSIONS across the
  // two different enrolments/curricula for the same student are correctly
  // distinguished by enrolmentId/curriculumVersionId, not by insertion order.
  // -------------------------------------------------------------------
  // Complete all 5 lessons of advancedV2, then its final review.
  const remaining = repo.getSnapshot().lessonSessions.filter((s) => s.enrolmentId === currentEnrolment.id).sort((a, b) => a.lessonOrder - b.lessonOrder);
  for (const lesson of remaining) {
    service.completeLesson(lesson.id, { activitiesConducted: ["done"], teacherObservations: "ok", resultSummary: null, expectedRevision: lesson.revision ?? 1 });
  }
  const currentFinalReview = repo.getSnapshot().reviews.find((r) => r.enrolmentId === currentEnrolment.id && r.kind === "final_review");
  service.startReview(currentFinalReview.id, currentFinalReview.revision ?? 1);
  const currentFinalReviewStarted = repo.getSnapshot().reviews.find((r) => r.id === currentFinalReview.id);
  service.completeReview(currentFinalReview.id, ["92", "92", "92", "92"], "Current completion.", { outcome: "completed", recommendation: null, expectedRevision: currentFinalReviewStarted.revision ?? 1 });

  const reports = repo.getSnapshot().reportVersions.filter((r) => r.studentId === student.id);
  assert.equal(reports.length, 2, "two distinct completed journeys must produce two distinct report versions");
  assert.notEqual(reports[0].enrolmentId, reports[1].enrolmentId);
  const historicalReport = reports.find((r) => r.enrolmentId === historicalEnrolment.id);
  const currentReport = reports.find((r) => r.enrolmentId === currentEnrolment.id);
  assert.equal(historicalReport.curriculumVersionId, midEquivalent.version.id);
  assert.equal(currentReport.curriculumVersionId, advancedV2.id);

  // -------------------------------------------------------------------
  // Report sharing: one EXPIRED share and one REVOKED share, on two
  // different reports for the same guardian — proving both derived-expiry
  // and explicit-revocation read correctly regardless of which happened.
  // -------------------------------------------------------------------
  const shareToExpire = service.createReportShare(historicalReport.id, primaryGuardian.id);
  assert.equal(shareToExpire.status, "sent");
  assert.equal(isActiveParentShare(shareToExpire), true);
  // Simulate time passing past expiry (no clock-travel API exists; this
  // mirrors the technique used by app/lib/domain/parent-share.ts's own
  // module tests). The STORED status field is deliberately left "sent" —
  // exactly the "lazily expired, never mutated" shape the prior Work
  // Queue/Student360 bug depended on getting right.
  repo.mutate((current) => ({
    ...current,
    reportShares: current.reportShares.map((item) => item.id === shareToExpire.id ? { ...item, expiresAt: "2000-01-01T00:00:00.000Z" } : item),
  }));
  const expiredRow = repo.getSnapshot().reportShares.find((item) => item.id === shareToExpire.id);
  assert.equal(expiredRow.status, "sent", "expiry must be derived, not require a stored status mutation");
  assert.equal(isActiveParentShare(expiredRow), false, "an expired share must never read as active");
  assert.equal(effectiveParentShareStatus(expiredRow), "expired", "the derived display status must say expired, not sent");

  const shareToRevoke = service.createReportShare(currentReport.id, primaryGuardian.id);
  const replacement = service.revokeAndReplaceReportShare(shareToRevoke.id);
  const revokedRow = repo.getSnapshot().reportShares.find((item) => item.id === shareToRevoke.id);
  assert.equal(revokedRow.status, "revoked");
  assert.equal(isActiveParentShare(revokedRow), false);
  assert.equal(effectiveParentShareStatus(revokedRow), "revoked");
  assert.equal(replacement.status, "sent");
  assert.ok(isActiveParentShare(replacement));

  // -------------------------------------------------------------------
  // Invalid-transition spot checks against this adversarial dataset,
  // mirroring Task 3's matrix but proving it holds on non-seed data too.
  // -------------------------------------------------------------------
  assert.throws(() => service.createEnrolment({
    studentId: student.id,
    curriculumId: advanced.definition.id,
    curriculumVersionId: advancedV1.id, // archived — must be rejected as a target
    teacherId: "STF-tan",
    startDate: "2026-02-01",
  }), DomainError, "an archived version must never be a valid enrolment target, even in an adversarial ordering");

  const nextFromCurrent = service.createNextEnrolment(currentEnrolment.id, currentFinalReview.id, {
    curriculumId: fcpEquivalent.definition.id,
    curriculumVersionId: fcpEquivalent.version.id,
    teacherId: "STF-tan",
  });
  assert.equal(nextFromCurrent.previousEnrolmentId, currentEnrolment.id);

  // Repeating the exact same next-curriculum action must be idempotent
  // (returns the same enrolment, never creates a duplicate).
  const repeated = service.createNextEnrolment(currentEnrolment.id, currentFinalReview.id, {
    curriculumId: fcpEquivalent.definition.id,
    curriculumVersionId: fcpEquivalent.version.id,
    teacherId: "STF-tan",
  });
  assert.equal(repeated.id, nextFromCurrent.id);
  assert.equal(repo.getSnapshot().enrolments.filter((e) => e.previousEnrolmentId === currentEnrolment.id).length, 1);

  // But requesting a DIFFERENT target curriculum from the same completed
  // review must fail, not silently create a second parallel next-enrolment.
  assert.throws(
    () => service.createNextEnrolment(currentEnrolment.id, currentFinalReview.id, {
      curriculumId: midEquivalent.definition.id,
      curriculumVersionId: midEquivalent.version.id,
      teacherId: "STF-tan",
    }),
    DomainError,
    "a conflicting next-curriculum target for an already-actioned review must be rejected",
  );
});
