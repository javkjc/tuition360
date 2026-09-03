import assert from "node:assert/strict";
import test from "node:test";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { DomainError, EduTrackService } from "../app/services/edu-track-service.ts";
import { computeOverallScore, isValidRubricThresholds, parseScore, resolveTier } from "../app/lib/domain/scoring.ts";
import { activeEnrolment, findStudent } from "../app/data/selectors.ts";

function makeRuntime() {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  return { repo, service: new EduTrackService(repo) };
}

// ---------------------------------------------------------------------------
// Safe lookup — a missing identifier never substitutes another record.
// ---------------------------------------------------------------------------

test("safe lookups return null instead of another student's data", () => {
  const { repo } = makeRuntime();
  assert.equal(repo.studentById("STU-9999"), null);
  assert.equal(findStudent(repo.getSnapshot(), "STU-9999"), null);
  assert.equal(activeEnrolment(repo.getSnapshot(), "STU-9999"), null);
  assert.equal(repo.enrolmentById("ENR-nope"), null);
  assert.equal(repo.reportVersionById("RPV-nope"), null);
  assert.equal(repo.lessonSessionById("ENR-j-2-LES-99"), null);
  assert.equal(repo.reviewById("REV-nope"), null);
  assert.equal(repo.reportShareByToken("not-a-real-token"), null);
  assert.equal(repo.completedScreeningForStudent("STU-9999"), null);
});

test("a lesson session cannot be resolved through a mismatched enrolment or student", () => {
  const { repo } = makeRuntime();
  const lesson = repo.lessonSessionById("ENR-j-2-LES-07");
  assert.equal(lesson.studentId, "STU-0001");
  assert.equal(lesson.enrolmentId, "ENR-j-2");
  assert.notEqual(lesson.studentId, "STU-0002");
  assert.equal(repo.enrolmentsForStudent("STU-0002").some((e) => e.id === "ENR-j-2"), false);
});

// ---------------------------------------------------------------------------
// Multi-curriculum history — curricula coexist without overwriting each other.
// ---------------------------------------------------------------------------

test("student J holds a completed curriculum and an in-progress curriculum simultaneously", () => {
  const { repo } = makeRuntime();
  const db = repo.getSnapshot();
  const completed = db.enrolments.find((e) => e.id === "ENR-j-1");
  const inProgress = db.enrolments.find((e) => e.id === "ENR-j-2");
  assert.equal(completed.status, "completed");
  assert.equal(inProgress.status, "in_progress");
  assert.notEqual(completed.curriculumVersionId, inProgress.curriculumVersionId);
  const jLessons = db.lessonSessions.filter((s) => s.studentId === "STU-0001");
  assert.equal(jLessons.filter((s) => s.enrolmentId === "ENR-j-1" && s.status === "completed").length, 12);
  assert.equal(jLessons.filter((s) => s.enrolmentId === "ENR-j-2" && s.status === "completed").length, 6);
});

test("starting delivery preserves existing and completed lesson history", () => {
  const { repo, service } = makeRuntime();
  const before = structuredClone(repo.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-j-2"));
  service.startEnrolment("ENR-j-2");
  assert.deepEqual(repo.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-j-2"), before);
});

test("completing a curriculum B lesson leaves completed curriculum A records untouched", () => {
  const { repo } = makeRuntime();
  const service = new EduTrackService(repo, "STF-audit");
  const beforeA = structuredClone(repo.getSnapshot().lessonSessions.filter((s) => s.enrolmentId === "ENR-j-1"));
  const current = repo.getSnapshot().lessonSessions.find((s) => s.enrolmentId === "ENR-j-2" && s.status === "current");
  assert.equal(current.lessonOrder, 7);

  service.completeLesson(current.id, {
    activitiesConducted: ["Sentence drills"],
    teacherObservations: "Engaged well",
    issueTakeHome: true,
  });

  const after = repo.getSnapshot();
  assert.deepEqual(after.lessonSessions.filter((s) => s.enrolmentId === "ENR-j-1"), beforeA);
  assert.equal(after.enrolments.find((e) => e.id === "ENR-j-1").status, "completed");
  assert.equal(after.enrolments.find((e) => e.id === "ENR-j-2").status, "in_progress");
  assert.equal(after.lessonSessions.find((s) => s.id === current.id).status, "completed");
  assert.equal(after.activityRecords.find((record) => record.entityId === current.id && record.type === "lesson_completed").actorStaffId, "STF-audit");
  assert.equal(
    after.lessonSessions.filter((s) => s.enrolmentId === "ENR-j-2" && s.status === "completed").length,
    7,
  );
});

// ---------------------------------------------------------------------------
// Version integrity — publishing v2 never mutates v1-referencing history.
// ---------------------------------------------------------------------------

test("publishing rubric v2 does not recalculate a session assessed under rubric v1", () => {
  const { repo } = makeRuntime();
  const db = repo.getSnapshot();
  const session = db.assessmentSessions.find((s) => s.id === "SES-j-screening");
  const pinnedRubricId = session.rubricVersionId;
  const pinnedTier = session.tierResult;
  const pinnedScore = session.overallScore;

  repo.mutate((database) => ({
    ...database,
    rubricVersions: [
      ...database.rubricVersions.map((v) => ({ ...v })),
      {
        id: "RUB-placement-v2-test",
        definitionId: database.rubricDefinitions[0].id,
        versionNumber: 2,
        status: "published",
        thresholds: [
          { tier: "tier_a", minOverallScore: 95 },
          { tier: "tier_b", minOverallScore: 80 },
          { tier: "tier_c", minOverallScore: 0 },
        ],
        publishedAt: new Date().toISOString(),
      },
    ],
    rubricDefinitions: database.rubricDefinitions.map((def) =>
      def.id === database.rubricDefinitions[0].id
        ? { ...def, currentVersionId: "RUB-placement-v2-test" }
        : def,
    ),
  }));

  const after = repo.getSnapshot().assessmentSessions.find((s) => s.id === "SES-j-screening");
  assert.equal(after.rubricVersionId, pinnedRubricId);
  assert.equal(after.tierResult, pinnedTier);
  assert.equal(after.overallScore, pinnedScore);
  assert.notEqual(after.rubricVersionId, "RUB-placement-v2-test");

  const oldVersion = repo.getSnapshot().rubricVersions.find((v) => v.id === pinnedRubricId);
  assert.deepEqual(resolveTier(pinnedScore, oldVersion), pinnedTier);
});

test("an enrolment keeps its exact assigned curriculum version when a newer one is published", () => {
  const { repo } = makeRuntime();
  const before = repo.getSnapshot().enrolments.find((e) => e.id === "ENR-m-1");
  assert.equal(before.curriculumVersionId, "CV-fdp-b-v2");

  repo.mutate((database) => ({
    ...database,
    curriculumVersions: [
      ...database.curriculumVersions.map((v) => ({ ...v })),
      {
        id: "CV-fdp-b-v3-test",
        definitionId: database.curriculumDefinitions.find((d) => d.code === "FDP-B").id,
        versionNumber: 3,
        status: "published",
        midReviewLessonNumber: 7,
        publishedAt: new Date().toISOString(),
        lessonTemplateIds: [],
      },
    ],
    curriculumDefinitions: database.curriculumDefinitions.map((def) =>
      def.code === "FDP-B" ? { ...def, currentVersionId: "CV-fdp-b-v3-test" } : def,
    ),
  }));

  const after = repo.getSnapshot().enrolments.find((e) => e.id === "ENR-m-1");
  assert.equal(after.curriculumVersionId, "CV-fdp-b-v2");
});

// ---------------------------------------------------------------------------
// Report snapshots — published reports are frozen historical artifacts.
// ---------------------------------------------------------------------------

test("published report versions keep their values when live student data changes", () => {
  const { repo, service } = makeRuntime();
  const reportBefore = structuredClone(repo.getSnapshot().reportVersions.find((r) => r.id === "RPV-j-scr-v1"));

  repo.mutate((database) => ({
    ...database,
    students: database.students.map((s) =>
      s.id === "STU-0001"
        ? { ...s, initial: "Z", dateOfBirth: "2015-01-01", status: "completed" }
        : s,
    ),
  }));
  const current = repo.getSnapshot().lessonSessions.find((s) => s.enrolmentId === "ENR-j-2" && s.status === "current");
  service.completeLesson(current.id, { activitiesConducted: [], teacherObservations: "x", issueTakeHome: false });

  const reportAfter = repo.getSnapshot().reportVersions.find((r) => r.id === "RPV-j-scr-v1");
  assert.deepEqual(reportAfter, reportBefore);
  assert.notEqual(repo.getSnapshot().students.find((s) => s.id === "STU-0001").initial, "J");
});

test("correcting a report creates a new version and supersedes the old one", () => {
  const { repo } = makeRuntime();
  const db = repo.getSnapshot();
  const superseded = db.reportVersions.filter((r) => r.type === "mid_curriculum_progress" && r.status === "superseded");
  const current = db.reportVersions.filter((r) => r.type === "mid_curriculum_progress" && r.status === "current");
  assert.equal(superseded.length, 1);
  assert.equal(current.length, 1);
  assert.equal(current[0].versionNumber, superseded[0].versionNumber + 1);
  assert.equal(current[0].sessionId, superseded[0].sessionId);
  assert.notDeepEqual(current[0].overallScore, null);
  assert.notEqual(current[0].criterionBreakdown.length, 0);
});

// ---------------------------------------------------------------------------
// Lesson completion idempotency.
// ---------------------------------------------------------------------------

test("repeating lesson completion does not duplicate activity or corrupt progress", () => {
  const { repo, service } = makeRuntime();
  const lesson = repo.getSnapshot().lessonSessions.find((s) => s.enrolmentId === "ENR-j-2" && s.status === "current");
  const input = { activitiesConducted: ["Warm-up"], teacherObservations: "Focused", issueTakeHome: true };

  service.completeLesson(lesson.id, input);
  const snapshotAfterFirst = repo.getSnapshot();
  service.completeLesson(lesson.id, input);
  const snapshotAfterSecond = repo.getSnapshot();

  const activities = (db) =>
    db.activityRecords.filter(
      (r) => r.entityType === "lesson_session" && r.entityId === lesson.id,
    );
  assert.equal(activities(snapshotAfterFirst).length, 2);
  assert.deepEqual(activities(snapshotAfterSecond), activities(snapshotAfterFirst));
  assert.equal(
    snapshotAfterSecond.lessonSessions.filter((s) => s.enrolmentId === "ENR-j-2" && s.status === "completed").length,
    7,
  );
  assert.equal(
    snapshotAfterSecond.lessonSessions.filter((s) => s.enrolmentId === "ENR-j-2" && s.status === "current").length,
    1,
  );
  assert.notEqual(snapshotAfterSecond.lessonSessions.find((s) => s.id === lesson.id).takeHome, null);

  assert.throws(() => service.completeLesson("ENR-j-2-LES-99", input), DomainError);
});

test("completing a lesson never mutates the lesson template or other enrolments", () => {
  const { repo, service } = makeRuntime();
  const templatesBefore = structuredClone(repo.getSnapshot().lessonTemplates);
  const kLessonsBefore = structuredClone(repo.getSnapshot().lessonSessions.filter((s) => s.studentId === "STU-0004"));
  const lesson = repo.getSnapshot().lessonSessions.find((s) => s.enrolmentId === "ENR-j-2" && s.status === "current");
  service.completeLesson(lesson.id, { activitiesConducted: [], teacherObservations: "", issueTakeHome: false });
  const db = repo.getSnapshot();
  assert.deepEqual(db.lessonTemplates, templatesBefore);
  assert.deepEqual(db.lessonSessions.filter((s) => s.studentId === "STU-0004"), kLessonsBefore);
});

// ---------------------------------------------------------------------------
// Scoring source of truth.
// ---------------------------------------------------------------------------

const SCORING_VERSION = {
  maxCriterionScore: 100,
  criteria: [
    { id: "c1", label: "Communication", weight: 0.3 },
    { id: "c2", label: "Recognition", weight: 0.25 },
    { id: "c3", label: "Attention", weight: 0.2 },
    { id: "c4", label: "Motor skills", weight: 0.25 },
  ],
};

function resultsOf(scores) {
  return SCORING_VERSION.criteria.map((criterion, index) => ({
    criterionId: criterion.id,
    label: criterion.label,
    weight: criterion.weight,
    score: scores[index],
  }));
}

test("parseScore rejects invalid numeric input and clamps ranges — NaN can never escape", () => {
  assert.equal(parseScore("", 100), null);
  assert.equal(parseScore("   ", 100), null);
  assert.equal(parseScore("abc", 100), null);
  assert.equal(parseScore("NaN", 100), null);
  assert.equal(parseScore("Infinity", 100), null);
  assert.equal(parseScore("-4", 100), 0);
  assert.equal(parseScore("150", 100), 100);
  assert.equal(parseScore("42.6", 100), 43);
  assert.equal(parseScore(" 60 ", 100), 60);
});

test("computeOverallScore applies criterion weighting", () => {
  assert.equal(computeOverallScore(SCORING_VERSION, resultsOf([50, 50, 50, 50])), 50);
  assert.equal(computeOverallScore(SCORING_VERSION, resultsOf([100, 0, 0, 0])), 30);
  assert.equal(computeOverallScore(SCORING_VERSION, resultsOf([55, 65, 60, 62])), 60);
  assert.equal(computeOverallScore(SCORING_VERSION, []), 0);
});

const BOUNDARY_RUBRIC = {
  thresholds: [
    { tier: "tier_a", minOverallScore: 70 },
    { tier: "tier_b", minOverallScore: 40 },
    { tier: "tier_c", minOverallScore: 0 },
  ],
};

test("resolveTier honours rubric boundaries exactly", () => {
  assert.equal(resolveTier(70, BOUNDARY_RUBRIC), "tier_a");
  assert.equal(resolveTier(69, BOUNDARY_RUBRIC), "tier_b");
  assert.equal(resolveTier(40, BOUNDARY_RUBRIC), "tier_b");
  assert.equal(resolveTier(39, BOUNDARY_RUBRIC), "tier_c");
  assert.equal(resolveTier(0, BOUNDARY_RUBRIC), "tier_c");
  assert.equal(resolveTier(-1, BOUNDARY_RUBRIC), null);
});

test("rubric definitions require complete, finite, non-overlapping tier boundaries", () => {
  assert.equal(isValidRubricThresholds(BOUNDARY_RUBRIC.thresholds), true);
  assert.equal(isValidRubricThresholds([
    { tier: "tier_a", minOverallScore: 70 },
    { tier: "tier_b", minOverallScore: 40 },
  ]), false);
  assert.equal(isValidRubricThresholds([
    { tier: "tier_a", minOverallScore: 70 },
    { tier: "tier_b", minOverallScore: 40 },
    { tier: "tier_b", minOverallScore: 0 },
  ]), false);
  assert.equal(isValidRubricThresholds([
    { tier: "tier_a", minOverallScore: 70 },
    { tier: "tier_b", minOverallScore: 40 },
    { tier: "tier_c", minOverallScore: Number.NaN },
  ]), false);
  assert.equal(isValidRubricThresholds([
    { tier: "tier_a", minOverallScore: 40 },
    { tier: "tier_b", minOverallScore: 70 },
    { tier: "tier_c", minOverallScore: 0 },
  ]), false);
  assert.equal(resolveTier(Number.POSITIVE_INFINITY, BOUNDARY_RUBRIC), null);
});

// ---------------------------------------------------------------------------
// Screening lifecycle through the service.
// ---------------------------------------------------------------------------

test("screening completion freezes results, recommends by tier, publishes a snapshot", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  const studentA = db.students.find((s) => s.initial === "A");
  const sessionId = service.startScreening(studentA.id, studentA.assignedTeacherId);

  const draft = repo.getSnapshot().assessmentSessions.find((s) => s.id === sessionId);
  assert.equal(draft.status, "draft");
  const pinnedAssessment = repo.getSnapshot().assessmentVersions.find((v) => v.id === draft.assessmentVersionId);
  const pinnedRubric = repo.getSnapshot().rubricVersions.find((v) => v.id === draft.rubricVersionId);
  assert.equal(pinnedAssessment.status, "published");
  assert.equal(pinnedRubric.status, "published");

  service.completeScreening(sessionId, ["55", "65", "60", "62"], "Cooperative session.");

  const firstPass = repo.getSnapshot().assessmentSessions.find((s) => s.id === sessionId);
  assert.equal(firstPass.overallScore, 60);
  assert.equal(firstPass.tierResult, "tier_b");
  assert.equal(firstPass.criterionResults.length, 4);
  assert.equal(firstPass.completedAt != null, true);

  const recommendation = repo.getSnapshot().enrolments.find(
    (e) => e.studentId === studentA.id && e.status === "recommended",
  );
  assert.notEqual(recommendation, undefined);
  const recommendedDefinition = repo
    .getSnapshot()
    .curriculumVersions.find((v) => v.id === recommendation.curriculumVersionId).definitionId;
  assert.equal(recommendedDefinition, "CUR-fdp-b");

  const report = repo
    .getSnapshot()
    .reportVersions.find((r) => r.sessionId === sessionId && r.type === "screening_evaluation");
  assert.equal(report.overallScore, 60);
  assert.deepEqual(
    report.criterionBreakdown.map((item) => item.score),
    [55, 65, 60, 62],
  );

  assert.throws(
    () => service.completeScreening(sessionId, ["90", "90", "90", "90"], "again"),
    /immutable/,
  );
});

test("re-screening creates new history instead of destroying the original screening", () => {
  const { repo, service } = makeRuntime();
  const db = repo.getSnapshot();
  const studentM = db.students.find((s) => s.initial === "M");
  const original = repo.getSnapshot().assessmentSessions.find((s) => s.kind === "screening" && s.studentId === studentM.id);
  const originalJson = JSON.stringify(original);

  const secondId = service.startScreening(studentM.id, studentM.assignedTeacherId);
  service.completeScreening(secondId, ["80", "85", "78", "82"], "Improved session.");

  const after = repo.getSnapshot();
  assert.equal(JSON.stringify(after.assessmentSessions.find((s) => s.id === original.id)), originalJson);
  const screenings = after.assessmentSessions.filter((s) => s.kind === "screening" && s.studentId === studentM.id);
  assert.equal(screenings.length, 2);
  const second = after.assessmentSessions.find((s) => s.id === secondId);
  const secondScores = ["80", "85", "78", "82"].map(Number);
  assert.equal(
    second.overallScore,
    Math.round(secondScores[0] * 0.3 + secondScores[1] * 0.25 + secondScores[2] * 0.2 + secondScores[3] * 0.25),
  );
  assert.equal(second.tierResult, "tier_a");
});

test("invalid criterion scores abort completion — nothing invalid reaches storage", () => {
  const { repo, service } = makeRuntime();
  const studentA = repo.getSnapshot().students.find((s) => s.initial === "A");
  const sessionId = service.startScreening(studentA.id, studentA.assignedTeacherId);
  assert.throws(() => service.completeScreening(sessionId, ["abc", "10", "10", "10"], ""), /Invalid score/);
  const session = repo.getSnapshot().assessmentSessions.find((s) => s.id === sessionId);
  assert.equal(session.status, "draft");
});

// ---------------------------------------------------------------------------
// Parent decisions bind to the correct guardian / report / student.
// ---------------------------------------------------------------------------

test("parent decision binds to the exact report version's own student and guardian", () => {
  const { repo, service } = makeRuntime();
  service.recordParentDecision("RPV-m-scr-v1", "accepted", "GRD-m");
  const decision = repo.getSnapshot().parentDecisions.find((d) => d.reportVersionId === "RPV-m-scr-v1");
  assert.equal(decision.studentId, "STU-0002");
  const guardian = repo.getSnapshot().guardians.find((g) => g.id === decision.guardianId);
  assert.equal(guardian.studentId, "STU-0002");

  service.recordParentDecision("RPV-k-comp-v1", "accepted", "GRD-k");
  const kDecision = repo.getSnapshot().parentDecisions.find((d) => d.reportVersionId === "RPV-k-comp-v1");
  assert.equal(kDecision.studentId, "STU-0004");
  assert.notEqual(kDecision.guardianId, decision.guardianId);

  const before = repo.getSnapshot().parentDecisions.length;
  service.recordParentDecision("RPV-m-scr-v1", "discussion_requested", "GRD-m");
  assert.equal(repo.getSnapshot().parentDecisions.length, before);

  assert.throws(() => service.recordParentDecision("RPV-nope", "accepted", "GRD-family"), DomainError);
});

test("demo parent decisions use the guardian bound to the report share", () => {
  const { repo, service } = makeRuntime();
  repo.replaceSnapshot({
    ...repo.getSnapshot(),
    reportShares: [
      ...repo.getSnapshot().reportShares,
      {
        id: "SHR-j-family-test",
        reportVersionId: "RPV-j-mid-v2",
        guardianId: "GRD-family",
        token: "share-token-j-family-test",
        createdAt: "2026-09-03T08:00:00.000Z",
        expiresAt: null,
        status: "sent",
        firstViewedAt: null,
        lastViewedAt: null,
      },
    ],
  });
  service.recordParentDecision("RPV-j-mid-v2", "discussion_requested", "GRD-family");
  assert.equal(repo.getSnapshot().parentDecisions.filter((decision) => decision.reportVersionId === "RPV-j-mid-v2").length, 2);
  assert.equal(repo.getSnapshot().parentDecisions.find((decision) => decision.reportVersionId === "RPV-j-mid-v2" && decision.guardianId === "GRD-family")?.studentId, "STU-0001");
});

test("accepting a screening recommendation moves only that student's matching enrolment", () => {
  const { repo, service } = makeRuntime();
  const statusesBefore = new Map(repo.getSnapshot().enrolments.map((e) => [e.id, e.status]));
  service.recordParentDecision("RPV-m-scr-v1", "accepted", "GRD-m");
  const db = repo.getSnapshot();
  assert.equal(db.enrolments.find((e) => e.id === "ENR-m-1").status, "parent_accepted");
  for (const enrolment of db.enrolments) {
    if (enrolment.id !== "ENR-m-1") {
      assert.equal(enrolment.status, statusesBefore.get(enrolment.id));
    }
  }
});
