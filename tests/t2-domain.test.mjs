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
