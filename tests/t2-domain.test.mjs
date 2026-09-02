import assert from "node:assert/strict";
import test from "node:test";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { DomainError, EduTrackService } from "../app/services/edu-track-service.ts";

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
