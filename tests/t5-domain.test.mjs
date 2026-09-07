import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import {
  calculateLessonProgress,
  calculateTakeHomeProgress,
  getEnrolmentProgress,
  getStudentProgress,
} from "../app/data/progress.ts";

test("progress derives partial and historical lesson state from the pinned enrolment", () => {
  const database = buildSeedDatabase();
  const progress = getStudentProgress(database, "STU-0001");

  assert.equal(progress.currentEnrolment?.enrolment.id, "ENR-j-2");
  assert.equal(progress.currentEnrolment?.curriculumVersion.id, "CV-fdp-b-v2");
  assert.deepEqual(progress.currentEnrolment?.lessonsProgress, {
    completed: 6,
    total: 12,
    percent: 50,
  });
  // ENR-j-2 has completed exactly 6 of 12 lessons, and its mid_review is due after
  // lesson 6 (REV-j-e2-mid) — the mid-review milestone is reached, so the enrolment
  // is ready for that review even though lesson delivery is only half complete.
  assert.equal(progress.currentEnrolment?.journeyStage, "CURRICULUM_REVIEW");
  assert.equal(progress.currentEnrolment?.readyForReview, true);
  assert.equal(progress.currentEnrolment?.nextPendingReview?.review.id, "REV-j-e2-mid");
  assert.equal(progress.historicalEnrolments.length, 1);
  assert.equal(progress.historicalEnrolments[0]?.curriculumVersion.id, "CV-fcp-a-v3");
  assert.equal(progress.screening?.overallScore, 61);
  assert.equal(progress.screening?.tierResult, "tier_b");
});

test("screening baseline follows exact enrolment provenance across screening history", () => {
  const database = buildSeedDatabase();
  const current = database.enrolments.find((item) => item.id === "ENR-r-1");
  const source = database.assessmentSessions.find((item) => item.id === "SES-r-screening");
  assert.ok(current);
  assert.ok(source);

  const newerDifferentRecommendation = {
    ...source,
    id: "SES-r-newer-different-recommendation",
    completedAt: "2026-08-29T09:30:00.000Z",
    recommendationCurriculumVersionId: "CV-acp-c-v1",
  };
  const newerIncomplete = {
    ...source,
    id: "SES-r-newer-incomplete",
    status: "draft",
    completedAt: null,
    recommendationCurriculumVersionId: "CV-acp-c-v1",
  };
  const progress = getStudentProgress({
    ...database,
    assessmentSessions: [...database.assessmentSessions, newerDifferentRecommendation, newerIncomplete],
  }, "STU-0005");

  assert.equal(progress.screening?.session.id, "SES-r-screening");
  assert.equal(progress.currentEnrolment?.screening?.session.id, "SES-r-screening");
  assert.equal(progress.screening?.recommendationCurriculumVersion?.id, "CV-fdp-b-v2");
});

test("a current enrolment never borrows a pending enrolment screening baseline", () => {
  const database = buildSeedDatabase();
  const current = database.enrolments.find((item) => item.id === "ENR-j-2");
  assert.ok(current);
  const currentWithoutBaseline = {
    ...current,
    id: "ENR-j-current-without-baseline",
    curriculumVersionId: "CV-acp-c-v1",
    sourceScreeningId: null,
  };
  const pending = {
    ...current,
    id: "ENR-j-pending-with-baseline",
    status: "recommended",
    sourceScreeningId: "SES-j-screening",
    createdAt: "2026-08-20T10:00:00.000Z",
  };
  const progress = getStudentProgress({
    ...database,
    enrolments: [...database.enrolments.filter((item) => item.id !== current.id), currentWithoutBaseline, pending],
  }, "STU-0001");

  assert.equal(progress.currentEnrolment?.enrolment.id, currentWithoutBaseline.id);
  assert.equal(progress.currentEnrolment?.screening, null);
  assert.equal(progress.screening, null);
});

test("legacy and historical enrolments use only version-matched screening fallbacks", () => {
  const database = buildSeedDatabase();
  const historicalScreening = database.assessmentSessions.find((item) => item.id === "SES-j-screening");
  const historical = database.enrolments.find((item) => item.id === "ENR-j-1");
  const current = database.enrolments.find((item) => item.id === "ENR-j-2");
  assert.ok(historicalScreening);
  assert.ok(historical);
  assert.ok(current);

  const matchingHistoricalScreening = {
    ...historicalScreening,
    id: "SES-j-historical-fcp",
    completedAt: "2026-04-30T09:30:00.000Z",
    recommendationCurriculumVersionId: "CV-fcp-a-v3",
  };
  const progress = getStudentProgress({
    ...database,
    assessmentSessions: [...database.assessmentSessions, matchingHistoricalScreening],
  }, "STU-0001");

  assert.equal(progress.currentEnrolment?.enrolment.id, "ENR-j-2");
  assert.equal(progress.currentEnrolment?.screening?.session.id, "SES-j-screening");
  assert.equal(progress.historicalEnrolments[0]?.screening?.session.id, "SES-j-historical-fcp");
});

test("no matching screening produces no baseline instead of borrowing another recommendation", () => {
  const database = buildSeedDatabase();
  const enrolment = {
    ...database.enrolments.find((item) => item.id === "ENR-m-1"),
    id: "ENR-a-no-screening-match",
    studentId: "STU-0003",
    curriculumVersionId: "CV-acp-c-v1",
    status: "recommended",
    sourceScreeningId: null,
  };
  const progress = getStudentProgress({
    ...database,
    enrolments: [...database.enrolments, enrolment],
  }, "STU-0003");

  assert.equal(progress.currentEnrolment, null);
  assert.equal(progress.pendingEnrolments[0]?.enrolment.id, "ENR-a-no-screening-match");
  assert.equal(progress.pendingEnrolments[0]?.screening, null);
  assert.equal(progress.screening, null);
});

test("100% lesson progress is review readiness, not enrolment completion", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-j-2");
  assert.ok(enrolment);
  const allCompleted = database.lessonSessions.map((session) =>
    session.enrolmentId === enrolment.id ? { ...session, status: "completed" } : session,
  );
  const progress = getEnrolmentProgress({ ...database, lessonSessions: allCompleted }, enrolment);

  assert.deepEqual(progress.lessonsProgress, { completed: 12, total: 12, percent: 100 });
  assert.equal(progress.readyForReview, true);
  assert.equal(progress.journeyStage, "CURRICULUM_REVIEW");
  assert.equal(progress.enrolment.status, "in_progress");
  assert.equal(progress.enrolment.completedAt, null);
});

test("zero lessons and no take-home assignments stay valid zero states", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-k-2");
  assert.ok(enrolment);
  const emptyVersion = { ...database.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId), lessonTemplateIds: [] };
  const emptyDatabase = {
    ...database,
    curriculumVersions: database.curriculumVersions.map((item) => item.id === emptyVersion.id ? emptyVersion : item),
    lessonSessions: database.lessonSessions.filter((item) => item.enrolmentId !== enrolment.id),
  };
  const enrolmentProgress = getEnrolmentProgress(emptyDatabase, enrolment);
  const assignmentsProgress = calculateTakeHomeProgress([]);

  assert.deepEqual(enrolmentProgress.lessonsProgress, { completed: 0, total: 0, percent: 0 });
  assert.equal(enrolmentProgress.readyForReview, false);
  assert.deepEqual(assignmentsProgress, { assigned: 0, completed: 0, outstanding: 0 });
  assert.equal(enrolmentProgress.journeyStage, "ENROLMENT");
});

test("take-home progress distinguishes completed work from outstanding work", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-j-2");
  assert.ok(enrolment);
  const assignments = [
    { id: "THA-t5-completed", studentId: "STU-0001", enrolmentId: "ENR-j-2", lessonSessionId: "ENR-j-2-LES-05", title: "Practice words", instructions: "Read the words twice.", summary: null, attachmentRef: null, status: "completed", assignedByStaffId: "STF-tan", assignedAt: "2026-08-12T09:00:00.000Z", completedAt: "2026-08-13T09:00:00.000Z", revision: 2, createdAt: "2026-08-12T09:00:00.000Z", updatedAt: "2026-08-13T09:00:00.000Z" },
    { id: "THA-t5-assigned", studentId: "STU-0001", enrolmentId: "ENR-j-2", lessonSessionId: "ENR-j-2-LES-06", title: "Build sentences", instructions: "Build three sentences.", summary: null, attachmentRef: null, status: "assigned", assignedByStaffId: "STF-tan", assignedAt: "2026-08-18T09:00:00.000Z", completedAt: null, revision: 1, createdAt: "2026-08-18T09:00:00.000Z", updatedAt: "2026-08-18T09:00:00.000Z" },
  ];
  const progress = getEnrolmentProgress({ ...database, takeHomeAssignments: assignments }, enrolment);
  assert.deepEqual(progress.assignmentsProgress, { assigned: 2, completed: 1, outstanding: 1 });
});

test("partial initialization cannot report complete and remains isolated to its enrolment", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-j-2");
  assert.ok(enrolment);
  const partial = database.lessonSessions.filter((item) => item.enrolmentId === enrolment.id).slice(0, 2).map((item, index) => ({
    ...item,
    status: index === 0 ? "completed" : "current",
  }));
  const progress = getEnrolmentProgress({ ...database, lessonSessions: partial }, enrolment);

  assert.deepEqual(progress.lessonsProgress, { completed: 1, total: 12, percent: 8 });
  assert.equal(progress.readyForReview, false);
  assert.equal(progress.lessons.length, 2);
  assert.equal(calculateLessonProgress(partial, progress.curriculumVersion), 8);
  assert.equal(progress.assignmentsProgress.outstanding, 0);
});

test("malformed foreign-version lesson sessions and assignments fail closed", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-j-2");
  const sourceLesson = database.lessonSessions.find((item) => item.id === "ENR-j-2-LES-07");
  const foreignTemplate = database.lessonTemplates.find((item) => item.curriculumVersionId === "CV-acp-c-v1");
  assert.ok(enrolment);
  assert.ok(sourceLesson);
  assert.ok(foreignTemplate);

  const malformedLesson = { ...sourceLesson, id: "ENR-j-2-LES-foreign", lessonTemplateId: foreignTemplate.id, lessonOrder: 13 };
  assert.throws(
    () => getEnrolmentProgress({ ...database, lessonSessions: [...database.lessonSessions, malformedLesson] }, enrolment),
    /lesson_reference/,
  );

  const malformedAssignment = {
    id: "THA-t5-foreign-lesson",
    studentId: "STU-0001",
    enrolmentId: "ENR-j-2",
    lessonSessionId: "ENR-k-2-LES-01",
    title: "Foreign lesson",
    instructions: "Do not count this.",
    summary: null,
    attachmentRef: null,
    status: "completed",
    assignedByStaffId: "STF-tan",
    assignedAt: "2026-08-20T09:00:00.000Z",
    completedAt: "2026-08-21T09:00:00.000Z",
    revision: 2,
    createdAt: "2026-08-20T09:00:00.000Z",
    updatedAt: "2026-08-21T09:00:00.000Z",
  };
  assert.throws(
    () => getEnrolmentProgress({ ...database, takeHomeAssignments: [malformedAssignment] }, enrolment),
    /assignment_reference/,
  );
});

test("an enrolment projection cannot read lessons belonging to another student", () => {
  const database = buildSeedDatabase();
  const enrolment = database.enrolments.find((item) => item.id === "ENR-j-2");
  assert.ok(enrolment);
  const mismatchedEnrolment = { ...enrolment, studentId: "STU-0004" };
  const progress = getEnrolmentProgress(database, mismatchedEnrolment);

  assert.equal(progress.lessons.length, 0);
  assert.equal(progress.assignments.length, 0);
  assert.equal(progress.screening, null);
});

test("a newly published curriculum version does not alter historical progress", () => {
  const database = buildSeedDatabase();
  const historical = database.enrolments.find((item) => item.id === "ENR-j-1");
  const currentVersion = database.curriculumVersions.find((item) => item.id === "CV-fcp-a-v3");
  const definition = database.curriculumDefinitions.find((item) => item.id === currentVersion?.definitionId);
  assert.ok(historical);
  assert.ok(currentVersion);
  assert.ok(definition);

  const before = getEnrolmentProgress(database, historical);
  const newerVersion = { ...currentVersion, id: "CV-fcp-a-v4", versionNumber: 4, publishedAt: "2026-09-01T09:00:00.000Z" };
  const after = getEnrolmentProgress({
    ...database,
    curriculumDefinitions: database.curriculumDefinitions.map((item) => item.id === definition.id ? { ...item, currentVersionId: newerVersion.id } : item),
    curriculumVersions: [...database.curriculumVersions, newerVersion],
  }, historical);

  assert.equal(before.curriculumVersion.id, "CV-fcp-a-v3");
  assert.equal(after.curriculumVersion.id, "CV-fcp-a-v3");
  assert.deepEqual(after.lessonsProgress, before.lessonsProgress);
  assert.equal(after.screening?.session.id, before.screening?.session.id);
});

test("operational and pending enrolments are separate from terminal history", () => {
  const database = buildSeedDatabase();
  const current = database.enrolments.find((item) => item.id === "ENR-j-2");
  assert.ok(current);
  const pendingRecommended = { ...current, id: "ENR-j-recommended", status: "recommended", curriculumVersionId: "CV-acp-c-v1", createdAt: "2026-08-20T09:00:00.000Z" };
  const pendingAccepted = { ...current, id: "ENR-j-accepted", status: "parent_accepted", curriculumVersionId: "CV-acp-c-v1", createdAt: "2026-08-21T09:00:00.000Z" };
  const historicalCancelled = { ...database.enrolments.find((item) => item.id === "ENR-j-1"), id: "ENR-j-cancelled", status: "cancelled", completedAt: null, createdAt: "2026-08-22T09:00:00.000Z" };
  const withPending = getStudentProgress({ ...database, enrolments: [...database.enrolments, pendingRecommended, pendingAccepted, historicalCancelled] }, "STU-0001");

  assert.equal(withPending.currentEnrolment?.enrolment.id, "ENR-j-2");
  assert.deepEqual(withPending.pendingEnrolments.map((item) => item.enrolment.id).sort(), ["ENR-j-3", "ENR-j-accepted", "ENR-j-recommended"]);
  assert.deepEqual(withPending.historicalEnrolments.map((item) => item.enrolment.id), ["ENR-j-1", "ENR-j-cancelled"]);

  const recommendedOnly = getStudentProgress(database, "STU-0002");
  assert.equal(recommendedOnly.currentEnrolment, null);
  assert.deepEqual(recommendedOnly.pendingEnrolments.map((item) => item.enrolment.id), ["ENR-m-1"]);

  const completedOnly = getStudentProgress({ ...database, enrolments: database.enrolments.filter((item) => item.id === "ENR-j-1") }, "STU-0001");
  assert.equal(completedOnly.currentEnrolment, null);
  assert.deepEqual(completedOnly.historicalEnrolments.map((item) => item.enrolment.id), ["ENR-j-1"]);
});

test("cancelled enrolments are historical and do not become current progress", () => {
  const database = buildSeedDatabase();
  const cancelled = database.enrolments.find((item) => item.id === "ENR-m-1");
  assert.ok(cancelled);
  const progress = getStudentProgress({
    ...database,
    enrolments: database.enrolments.map((item) => item.id === cancelled.id ? { ...item, status: "cancelled" } : item),
  }, "STU-0002");

  assert.equal(progress.currentEnrolment, null);
  assert.equal(progress.historicalEnrolments.length, 1);
  assert.equal(progress.historicalEnrolments[0]?.enrolment.status, "cancelled");
  assert.equal(progress.historicalEnrolments[0]?.journeyStage, "ENROLMENT");
});

test("a completed screening without an enrolment stays at the enrolment stage", () => {
  const database = buildSeedDatabase();
  const progress = getStudentProgress({
    ...database,
    enrolments: database.enrolments.filter((item) => item.studentId !== "STU-0002"),
  }, "STU-0002");
  assert.equal(progress.screening?.overallScore, 61);
  assert.equal(progress.currentEnrolment, null);
  assert.equal(progress.journeyStage, "ENROLMENT");
  assert.equal(progress.journeySteps[0]?.status, "completed");
});
