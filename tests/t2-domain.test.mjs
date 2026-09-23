import assert from "node:assert/strict";
import test from "node:test";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { DomainError, EduTrackService } from "../app/services/edu-track-service.ts";
import { validateResourceTransition } from "../worker/domain-validation.ts";

function makeRuntime() {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  return { repo, service: new EduTrackService(repo) };
}

test("screening progress saves partial results without changing pinned versions", () => {
  const { repo, service } = makeRuntime();
  const sessionId = service.startScreening("STU-0003", "STF-tan");
  const before = repo.getSnapshot().assessmentSessions.find((session) => session.id === sessionId);

  service.saveScreeningProgress(sessionId, ["72", "", "", ""], "Observed independent responses.");

  const saved = repo.getSnapshot().assessmentSessions.find((session) => session.id === sessionId);
  assert.equal(saved.status, "draft");
  assert.equal(saved.rubricVersionId, before.rubricVersionId);
  assert.equal(saved.assessmentVersionId, before.assessmentVersionId);
  assert.deepEqual(saved.criterionResults.map((result) => result.score), [72]);
  assert.equal(saved.observations, "Observed independent responses.");
  assert.equal(repo.getSnapshot().assessmentSessions.filter((session) => session.id === sessionId).length, 1);
  assert.throws(() => service.saveScreeningProgress(sessionId, ["72", "", "bad", ""], "Changed"), /Invalid score/);
});

test("completed screening stores exact recommendation version and staff acceptance is idempotent", () => {
  const { repo, service } = makeRuntime();
  const sessionId = service.startScreening("STU-0003", "STF-tan");
  service.completeScreening(sessionId, ["80", "80", "80", "80"], "Strong baseline.");

  const completed = repo.getSnapshot().assessmentSessions.find((session) => session.id === sessionId);
  assert.equal(completed.status, "completed");
  assert.equal(completed.recommendationCurriculumVersionId, "CV-acp-c-v1");
  const report = repo.getSnapshot().reportVersions.find((item) => item.sessionId === sessionId);
  assert.equal(report.recommendationCurriculumVersionId, "CV-acp-c-v1");
  const recommendation = repo.getSnapshot().enrolments.find((item) => item.sourceScreeningId === sessionId);
  assert.equal(recommendation.curriculumVersionId, "CV-acp-c-v1");
  assert.equal(recommendation.status, "recommended");

  const accepted = service.recordRecommendationDecision(sessionId, "accepted");
  assert.equal(accepted.status, "parent_accepted");
  service.recordRecommendationDecision(sessionId, "accepted");
  assert.equal(repo.getSnapshot().enrolments.filter((item) => item.sourceScreeningId === sessionId).length, 1);
  assert.equal(repo.getSnapshot().enrolments.find((item) => item.sourceScreeningId === sessionId).status, "parent_accepted");
});

test("tier recommendation resolves against whatever the centre has actually published for that tier, not a fixed seed id", () => {
  const { repo, service } = makeRuntime();

  // A real centre's own curriculum, created and published through the
  // normal admin flow, gets an id nothing like the seed's fixed CUR-acp-c.
  const { definition, version } = service.createCurriculum({
    name: "Centre-authored Advanced Track",
    code: "CAT-1",
    description: "Locally authored tier_a pathway.",
    targetTier: "tier_a",
    relatedAssessmentDefinitionId: "ASM-communication",
    midReviewLessonNumber: 1,
    expectedDurationWeeks: 4,
    finalReviewRequirements: "All lessons complete.",
  });
  service.addLessonTemplate(version.id, { title: "Lesson one", overview: "Intro", objectives: [], plannedActivities: [] });
  service.publishCurriculumVersion(version.id);

  // The seed's own tier_a curriculum is archived, so it is no longer an
  // eligible recommendation target — only the centre-authored one is left.
  service.archiveCurriculumVersion("CV-acp-c-v1", { force: true });

  const sessionId = service.startScreening("STU-0003", "STF-tan");
  service.completeScreening(sessionId, ["80", "80", "80", "80"], "Strong baseline.");

  const completed = repo.getSnapshot().assessmentSessions.find((session) => session.id === sessionId);
  assert.equal(completed.recommendationCurriculumVersionId, version.id);
  const recommendation = repo.getSnapshot().enrolments.find((item) => item.sourceScreeningId === sessionId);
  assert.equal(recommendation.curriculumVersionId, version.id);
  assert.equal(repo.getSnapshot().curriculumDefinitions.find((item) => item.id === definition.id)?.targetTier, "tier_a");
});

test("recommendation decision cannot resolve another student's screening", () => {
  const { service } = makeRuntime();
  assert.throws(() => service.recordRecommendationDecision("SES-nope", "accepted"), DomainError);
});

test("recommendation acceptance does not promote another curriculum version", () => {
  const { repo, service } = makeRuntime();
  const sessionId = service.startScreening("STU-0003", "STF-tan");
  service.completeScreening(sessionId, ["80", "80", "80", "80"], "Exact version test.");
  repo.mutate((database) => ({
    ...database,
    enrolments: [...database.enrolments, {
      id: "ENR-other-version",
      studentId: "STU-0003",
      curriculumVersionId: "CV-fcp-a-v3",
      teacherId: "STF-tan",
      startDate: null,
      expectedCompletionDate: null,
      completedAt: null,
      status: "recommended",
      createdAt: "2026-08-21T09:00:00.000Z",
      updatedAt: "2026-08-21T09:00:00.000Z",
    }],
  }));

  service.recordRecommendationDecision(sessionId, "accepted");
  const enrolments = repo.getSnapshot().enrolments.filter((item) => item.studentId === "STU-0003");
  assert.equal(enrolments.find((item) => item.sourceScreeningId === sessionId)?.status, "parent_accepted");
  assert.equal(enrolments.find((item) => item.id === "ENR-other-version")?.status, "recommended");
});

test("two screenings recommending the same curriculum remain independent", () => {
  const { repo, service } = makeRuntime();
  const firstScreening = service.startScreening("STU-0003", "STF-tan", "SES-same-version-1");
  service.completeScreening(firstScreening, ["80", "80", "80", "80"], "First screening.");
  const secondScreening = service.startScreening("STU-0003", "STF-tan", "SES-same-version-2");
  service.completeScreening(secondScreening, ["80", "80", "80", "80"], "Second screening.");

  const recommendations = repo.getSnapshot().enrolments.filter((item) => item.studentId === "STU-0003" && item.curriculumVersionId === "CV-acp-c-v1");
  assert.equal(recommendations.length, 2);
  service.recordRecommendationDecision(firstScreening, "accepted");
  assert.equal(repo.getSnapshot().enrolments.find((item) => item.sourceScreeningId === firstScreening)?.status, "parent_accepted");
  assert.equal(repo.getSnapshot().enrolments.find((item) => item.sourceScreeningId === secondScreening)?.status, "recommended");
});

test("recommended enrolments cannot bypass parent acceptance", () => {
  const { service } = makeRuntime();
  assert.throws(() => service.startEnrolment("ENR-m-1"), DomainError);
});

function setLessonState(repo, statuses, removeOrders = []) {
  const before = repo.getSnapshot();
  repo.replaceSnapshot({
    ...before,
    enrolments: before.enrolments.map((enrolment) => enrolment.id === "ENR-k-2"
      ? { ...enrolment, status: "in_progress", completedAt: null }
      : enrolment),
    lessonSessions: before.lessonSessions
      .filter((session) => session.enrolmentId !== "ENR-k-2" || !removeOrders.includes(session.lessonOrder))
      .map((session) => {
        const status = session.enrolmentId === "ENR-k-2" ? statuses[session.lessonOrder] ?? session.status : session.status;
        return status === "completed"
          ? { ...session, status, conductedAt: session.conductedAt ?? "2026-01-01T00:00:00.000Z" }
          : { ...session, status, conductedAt: null };
      }),
  });
}

test("final lesson completion leaves enrolment in progress until Curriculum Review", () => {
  const { repo, service } = makeRuntime();
  setLessonState(repo, Object.fromEntries(Array.from({ length: 16 }, (_, index) => [index + 1, index === 15 ? "current" : "completed"])));
  repo.replaceSnapshot({
    ...repo.getSnapshot(),
    reviews: [
      ...repo.getSnapshot().reviews,
      { id: "REV-t3-final", enrolmentId: "ENR-k-2", studentId: "STU-0004", kind: "final_review", status: "due", sessionId: null, dueAfterLessonOrder: 16 },
    ],
  });

  service.completeLesson("ENR-k-2-LES-16", { activitiesConducted: ["Final activity"], teacherObservations: "Ready for review", issueTakeHome: false });

  const afterLessons = repo.getSnapshot();
  const enrolment = afterLessons.enrolments.find((item) => item.id === "ENR-k-2");
  assert.equal(enrolment.status, "in_progress");
  assert.equal(enrolment.completedAt, null);
  assert.equal(afterLessons.lessonSessions.filter((item) => item.enrolmentId === "ENR-k-2" && item.status === "completed").length, 16);
  assert.equal(afterLessons.reportVersions.some((report) => report.enrolmentId === "ENR-k-2" && report.type === "curriculum_completion"), false);

  service.startReview("REV-t3-final", repo.reviewById("REV-t3-final")?.revision ?? 1);
  service.completeReview("REV-t3-final", ["80", "80", "80", "80"], "Curriculum review complete", { outcome: "completed", recommendation: null, expectedRevision: repo.reviewById("REV-t3-final")?.revision ?? 1 });

  const afterReview = repo.getSnapshot();
  const completedEnrolment = afterReview.enrolments.find((item) => item.id === "ENR-k-2");
  assert.equal(completedEnrolment.status, "completed");
  assert.notEqual(completedEnrolment.completedAt, null);
  assert.equal(afterReview.reportVersions.filter((report) => report.enrolmentId === "ENR-k-2" && report.type === "curriculum_completion").length, 1);
});

test("starting delivery repairs a missing first lesson and selects it as current", () => {
  const { repo, service } = makeRuntime();
  setLessonState(repo, {}, [1]);

  service.startEnrolment("ENR-k-2");

  const lessons = repo.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-k-2");
  assert.equal(lessons.length, 16);
  assert.equal(lessons.filter((session) => session.status === "current").length, 1);
  assert.equal(lessons.find((session) => session.status === "current").lessonOrder, 1);
  assert.equal(lessons.filter((session) => session.status === "completed").length, 0);
});

test("starting delivery repairs a missing middle lesson without changing completed history", () => {
  const { repo, service } = makeRuntime();
  const completed = Object.fromEntries([[1, "completed"], [2, "completed"], [3, "completed"], [4, "completed"], [5, "completed"], [6, "completed"], [7, "current"], [8, "upcoming"], [9, "upcoming"], [10, "upcoming"], [11, "upcoming"], [12, "upcoming"], [13, "upcoming"], [14, "upcoming"], [15, "upcoming"], [16, "upcoming"]]);
  setLessonState(repo, completed, [8]);
  const before = repo.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-k-2" && session.status === "completed");

  service.startEnrolment("ENR-k-2");

  const lessons = repo.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-k-2");
  assert.equal(lessons.length, 16);
  assert.equal(lessons.find((session) => session.status === "current").lessonOrder, 7);
  assert.deepEqual(lessons.filter((session) => session.status === "completed"), before);
  assert.equal(lessons.find((session) => session.lessonOrder === 8).status, "upcoming");
});

test("starting delivery repairs existing, missing, duplicate, and partially completed current states idempotently", () => {
  const cases = [
    { name: "existing current", statuses: { 1: "current", 2: "upcoming" }, expected: 1 },
    { name: "no current", statuses: { 1: "upcoming", 2: "upcoming" }, expected: 1 },
    { name: "two current lessons", statuses: { 1: "completed", 2: "current", 3: "current" }, expected: 2 },
    { name: "partially completed sequence", statuses: { 1: "completed", 2: "completed", 3: "upcoming", 4: "current", 5: "upcoming" }, expected: 3 },
  ];

  for (const scenario of cases) {
    const { repo, service } = makeRuntime();
    setLessonState(repo, scenario.statuses);
    service.startEnrolment("ENR-k-2");
    const repaired = structuredClone(repo.getSnapshot());
    service.startEnrolment("ENR-k-2");
    const lessons = repo.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-k-2");
    assert.equal(lessons.filter((session) => session.status === "current").length, 1, scenario.name);
    assert.equal(lessons.find((session) => session.status === "current").lessonOrder, scenario.expected, scenario.name);
    assert.deepEqual(repo.getSnapshot(), repaired, scenario.name);
  }
});

test("Lesson mutation payload bounds reject oversized activities and observations", () => {
  const { repo, service } = makeRuntime();
  const lesson = repo.getSnapshot().lessonSessions.find((session) => session.id === "ENR-j-2-LES-07");
  assert.throws(() => service.saveLessonProgress(lesson.id, {
    activitiesConducted: Array.from({ length: 21 }, (_, index) => `Activity ${index}`),
    teacherObservations: "ok",
  }), /maximum|activities/i);
  assert.throws(() => service.saveLessonProgress(lesson.id, {
    activitiesConducted: ["ok"],
    teacherObservations: "x".repeat(5001),
  }), /maximum|observations/i);
  assert.throws(() => service.saveLessonProgress(lesson.id, {
    activitiesConducted: ["x".repeat(241)],
    teacherObservations: "ok",
  }), /maximum|activity/i);
  assert.equal(repo.getSnapshot().lessonSessions.find((session) => session.id === lesson.id).teacherObservations, "");
});

test("lesson progress saves without completing the current session", () => {
  const { repo, service } = makeRuntime();
  const lesson = repo.getSnapshot().lessonSessions.find((session) => session.id === "ENR-j-2-LES-07");
  const beforeActivities = [...lesson.activitiesConducted];

  service.saveLessonProgress(lesson.id, {
    activitiesConducted: ["Warm-up recognition drill"],
    teacherObservations: "Needed one prompt.",
    resultSummary: "In progress",
  });

  const saved = repo.getSnapshot().lessonSessions.find((session) => session.id === lesson.id);
  assert.equal(saved.status, "current");
  assert.equal(saved.conductedAt, null);
  assert.deepEqual(saved.activitiesConducted, ["Warm-up recognition drill"]);
  assert.equal(saved.teacherObservations, "Needed one prompt.");
  assert.equal(saved.resultSummary, "In progress");
  assert.notDeepEqual(saved.activitiesConducted, beforeActivities);
});

test("completed lesson history rejects progress edits", () => {
  const { repo, service } = makeRuntime();
  const lesson = repo.getSnapshot().lessonSessions.find((session) => session.id === "ENR-j-2-LES-01");
  const before = structuredClone(lesson);

  assert.throws(() => service.saveLessonProgress(lesson.id, {
    activitiesConducted: ["Attempted overwrite"],
    teacherObservations: "Attempted overwrite",
    resultSummary: "Attempted overwrite",
  }), DomainError);
  assert.deepEqual(repo.getSnapshot().lessonSessions.find((session) => session.id === lesson.id), before);
});

test("lesson delivery rejects a template from another curriculum version", () => {
  const { repo, service } = makeRuntime();
  const lesson = repo.getSnapshot().lessonSessions.find((session) => session.id === "ENR-j-2-LES-07");
  const foreignTemplate = repo.getSnapshot().lessonTemplates.find((template) => template.curriculumVersionId === "CV-fcp-a-v3");
  repo.mutate((database) => ({
    ...database,
    lessonSessions: database.lessonSessions.map((session) => session.id === lesson.id ? { ...session, lessonTemplateId: foreignTemplate.id } : session),
  }));

  assert.throws(() => service.saveLessonProgress(lesson.id, {
    activitiesConducted: ["Should not save"],
    teacherObservations: "Should not save",
  }), /curriculum version/);
});

test("lesson templates remain immutable so historical reference content cannot drift", () => {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const before = repo.getSnapshot();
  const changed = {
    ...before,
    lessonTemplates: before.lessonTemplates.map((template) => template.id === "CV-fdp-b-v2-TPL-07"
      ? { ...template, overview: "Changed after delivery" }
      : template),
  };
  assert.throws(() => validateResourceTransition(before, changed, "curricula"), /Invalid Tuition360 domain transition/);
});
