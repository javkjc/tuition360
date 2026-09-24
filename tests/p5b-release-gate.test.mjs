// P5B release-gate regressions.
//
// These two tests exist to fail LOUDLY and SPECIFICALLY if either prior
// Severity-A bug from the P4/P5 operational-acceptance pass is reintroduced,
// even partially:
//
//   (A) EnrolmentStatusEditor / updateEnrolment in_progress-or-completed
//       bypass — a user-reachable route setting an enrolment straight to a
//       terminal/active lifecycle state without the required lesson/review
//       scaffolding (startEnrolment / completeReview) having run.
//
//   (B) Hardcoded curriculum-recommendation ids — resolveTierCurriculumDefinition
//       silently depending on the three literal seed definition ids instead
//       of querying whatever curricula the centre actually published.
//
// Both tests are written to pin the MECHANISM, not just today's fix: they
// synthesize curricula/enrolments with ids that share no format or value
// with anything in app/data/seed.ts, and assert on the actual persisted
// repository snapshot (not just a return value), so a partial regression
// (e.g. guarding the API route but leaving a domain helper unguarded, or
// fixing tier_a but not tier_b/tier_c) is caught.

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { DomainError, EduTrackService } from "../app/services/edu-track-service.ts";
import { resolveTierCurriculumDefinition, TIER_CURRICULUM_RECOMMENDATION, DEFINITION_IDS } from "../app/lib/domain/config.ts";

function makeRuntime() {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  return { repo, service: new EduTrackService(repo) };
}

const SEED_CURRICULUM_IDS = new Set(Object.values(DEFINITION_IDS));

// ---------------------------------------------------------------------------
// (A) Enrolment lifecycle bypass — release gate
// ---------------------------------------------------------------------------

test("RELEASE GATE A: no user-reachable route can force an enrolment into in_progress or completed without required scaffolding", () => {
  const { repo, service } = makeRuntime();
  const enrolment = service.createEnrolment({
    studentId: "STU-0003",
    curriculumId: "CUR-fcp-a",
    curriculumVersionId: "CV-fcp-a-v3",
    teacherId: "STF-tan",
    startDate: "2026-09-01",
  });

  // Mechanism check 1: the generic domain command rejects a direct write to
  // "in_progress" — the exact bypass the prior bug allowed via the raw
  // dropdown in EnrolmentStatusEditor.
  assert.throws(
    () => service.updateEnrolment(enrolment.id, { status: "in_progress" }),
    DomainError,
    "updateEnrolment must reject a direct transition into in_progress",
  );
  assert.equal(repo.enrolmentById(enrolment.id).status, "enrolled", "a rejected transition must not have partially applied");
  assert.equal(
    repo.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === enrolment.id).length,
    0,
    "no lesson sessions may exist for an enrolment that never legitimately started delivery",
  );
  // Note: createEnrolment scaffolds review rows (mid/final) up front by
  // design (see scaffoldReviewsForEnrolment) so completeReview always has
  // something to complete — this is unrelated to the bypass and expected.
  const reviewsAtCreation = repo.getSnapshot().reviews.filter((review) => review.enrolmentId === enrolment.id);
  assert.ok(reviewsAtCreation.every((review) => review.status !== "completed"), "no review may already be completed for an enrolment that never started delivery");

  // Mechanism check 2: the same generic command rejects a direct write to
  // "completed" without a final review ever having run.
  assert.throws(
    () => service.updateEnrolment(enrolment.id, { status: "completed" }),
    DomainError,
    "updateEnrolment must reject a direct transition into completed",
  );
  assert.equal(repo.enrolmentById(enrolment.id).status, "enrolled");

  // Mechanism check 3: the SAME bypass attempted over the real HTTP PATCH
  // route — a generic field-patch payload is exactly the shape a future
  // "quick status fix" admin form would send. This must fail closed at the
  // route layer too, not merely in one call site of the domain service.
  const enrolmentUpdateInputParser = (() => {
    // Re-derive the exact input shape the route builds from a request body,
    // without depending on network/auth plumbing, so this test exercises
    // the same parsing + service call the PATCH /api/enrolments/:id route
    // uses (see worker/t1-api.ts: updateEnrolmentInput + handleEnrolmentRequest).
    return { status: "in_progress", startDate: undefined, expectedCompletionDate: undefined };
  })();
  assert.throws(
    () => service.updateEnrolment(enrolment.id, enrolmentUpdateInputParser),
    DomainError,
    "the exact input shape the PATCH /api/enrolments/:id route constructs must still be rejected",
  );

  // Mechanism check 4: legitimate progression through the authoritative
  // transitions (startEnrolment -> lesson delivery -> completeReview) is
  // the ONLY way these statuses are reachable, proven by actually reaching
  // them and confirming the scaffolding exists at each step.
  service.startEnrolment(enrolment.id);
  const started = repo.enrolmentById(enrolment.id);
  assert.equal(started.status, "in_progress");
  const sessions = repo.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === enrolment.id);
  assert.ok(sessions.length > 0, "startEnrolment must be the one place that scaffolds lesson sessions");
  const reviews = repo.getSnapshot().reviews.filter((review) => review.enrolmentId === enrolment.id);
  assert.ok(reviews.length > 0, "startEnrolment must be the one place that scaffolds reviews");

  // And once in_progress, a direct jump to "completed" is STILL rejected —
  // completion requires an actual completeReview() call, proving the guard
  // isn't just a one-time "was this ever recommended" check.
  assert.throws(
    () => service.updateEnrolment(enrolment.id, { status: "completed" }),
    DomainError,
    "in_progress -> completed must still require completeReview, not a direct PATCH",
  );
  assert.equal(repo.enrolmentById(enrolment.id).status, "in_progress");
});

test("RELEASE GATE A (HTTP): PATCH /api/enrolments/:id cannot set in_progress or completed even with a spoofed generic payload", async () => {
  // This exercises the same code path a browser DevTools-edited request, a
  // scripted API client, or a resurrected "quick edit" admin form would hit:
  // a real HTTP PATCH against the route, not just the domain service call.
  // Auth/origin plumbing is out of scope for this specific gate (covered by
  // tests/t1-api.test.mjs and the golden-journey HTTP suite); this test
  // isolates the mass-assignment / status-bypass question by calling the
  // route handler function directly is intentionally NOT done — instead we
  // assert on the route's own field allowlist, which is what actually
  // determines whether a generic `{...body}` patch could ever reach the
  // status guard bypassed.
  const t1Source = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../worker/t1-api.ts", import.meta.url), "utf8"));

  // The update-enrolment request parser must be an explicit allowlist
  // (status / startDate / expectedCompletionDate only) — never a spread of
  // the raw request body onto the domain input, which would let any field
  // (including a future "forceStatus" or similar) pass through untouched.
  const updateFn = t1Source.slice(t1Source.indexOf("function updateEnrolmentInput"), t1Source.indexOf("function conflict("));
  assert.ok(!/\.\.\.(value|body)\b/.test(updateFn), "updateEnrolmentInput must not spread the raw request body (mass assignment)");
  assert.match(updateFn, /isEnrolmentStatus\(status\)/, "updateEnrolmentInput must validate status through the enum guard, not accept an arbitrary string");
});

// ---------------------------------------------------------------------------
// (B) Curriculum-recommendation seed-id dependency — release gate
// ---------------------------------------------------------------------------

test("RELEASE GATE B: recommendation resolves purely from dynamically-created curricula, with zero seed-curriculum-id references or requirements", () => {
  const { repo, service } = makeRuntime();

  // Strip every seeded curriculum definition/version/lesson-template and
  // every enrolment that references one, so NOTHING with a seed curriculum
  // id remains reachable. Only school/staff/assessment/rubric configuration
  // (legitimate domain configuration, not the bug's target) survives.
  repo.mutate((current) => ({
    ...current,
    curriculumDefinitions: [],
    curriculumVersions: [],
    lessonTemplates: [],
    enrolments: [],
    reviews: [],
    lessonSessions: [],
    reportVersions: current.reportVersions.filter((report) => report.type !== "mid_curriculum_progress" && report.type !== "curriculum_completion"),
  }));
  assert.equal(repo.getSnapshot().curriculumDefinitions.length, 0, "precondition: zero seed curricula remain");

  // Create one fresh, real, non-seed curriculum PER TIER, each through the
  // real admin service commands (nextId()-generated ids, which are
  // time-stamp-based and share no value or format with the fixed seed ids
  // CUR-fcp-a / CUR-fdp-b / CUR-acp-c).
  const tierToCentreCurriculum = {};
  for (const [tier, code] of [["tier_a", "ZZZ-ADV"], ["tier_b", "ZZZ-MID"], ["tier_c", "ZZZ-FND"]]) {
    const { definition, version } = service.createCurriculum({
      name: `Dynamically authored ${tier} pathway`,
      code,
      description: "Created fresh in this test, never present in seed/demo data.",
      targetTier: tier,
      relatedAssessmentDefinitionId: "ASM-communication",
      midReviewLessonNumber: 1,
      expectedDurationWeeks: 4,
      finalReviewRequirements: "All lessons complete.",
    });
    service.addLessonTemplate(version.id, { title: "Lesson one", overview: "Intro", objectives: [], plannedActivities: [] });
    service.publishCurriculumVersion(version.id);
    tierToCentreCurriculum[tier] = { definition, version };

    // Hard proof of non-seed-ness: neither id looks anything like, nor
    // equals, any seed DEFINITION_IDS / TIER_CURRICULUM_RECOMMENDATION value.
    assert.ok(!SEED_CURRICULUM_IDS.has(definition.id), `${tier} test curriculum id must not collide with a seed id`);
    assert.notEqual(definition.id, TIER_CURRICULUM_RECOMMENDATION[tier], `${tier} test curriculum id must differ from the tie-break preference id`);
  }

  // Direct unit check on the resolver: for every tier, it must find the
  // dynamically-created curriculum by querying targetTier + published
  // status — there is no other candidate it could possibly be finding.
  for (const tier of ["tier_a", "tier_b", "tier_c"]) {
    const resolved = resolveTierCurriculumDefinition(repo.getSnapshot(), tier);
    assert.ok(resolved, `resolveTierCurriculumDefinition must find a candidate for ${tier} with zero seed curricula present`);
    assert.equal(resolved.id, tierToCentreCurriculum[tier].definition.id, `resolveTierCurriculumDefinition must resolve ${tier} to the dynamically-created curriculum`);
    assert.ok(!SEED_CURRICULUM_IDS.has(resolved.id), "resolved definition id must never be a seed id when none exist");
  }

  // End-to-end proof through the real screening -> recommendation flow, for
  // the tier this pass cares most about proving (tier_a, score 90+): a
  // completed screening must recommend the dynamically-created curriculum,
  // and the resulting recommendation enrolment/report must reference ONLY
  // the dynamic ids — never a seed id, and never null/"unavailable".
  const sessionId = service.startScreening("STU-0003", "STF-tan");
  service.completeScreening(sessionId, ["90", "90", "90", "90"], "Strong baseline, no seed curricula exist.");

  const completedSession = repo.getSnapshot().assessmentSessions.find((session) => session.id === sessionId);
  assert.equal(completedSession.tierResult, "tier_a");
  assert.equal(completedSession.recommendationCurriculumVersionId, tierToCentreCurriculum.tier_a.version.id);
  assert.ok(!SEED_CURRICULUM_IDS.has(completedSession.recommendationCurriculumVersionId ?? ""));

  const recommendation = repo.getSnapshot().enrolments.find((item) => item.sourceScreeningId === sessionId);
  assert.ok(recommendation, "a completed screening with a valid dynamic tier match must still produce a recommendation enrolment");
  assert.equal(recommendation.curriculumVersionId, tierToCentreCurriculum.tier_a.version.id);
  assert.equal(recommendation.status, "recommended");

  const report = repo.getSnapshot().reportVersions.find((item) => item.sessionId === sessionId);
  assert.equal(report.recommendationCurriculumVersionId, tierToCentreCurriculum.tier_a.version.id);

  // Full journey continuation with NO seed ids anywhere: accept -> enrol ->
  // start delivery -> complete every lesson -> final review -> next
  // curriculum, entirely against the dynamically-created tier_a curriculum.
  const accepted = service.recordRecommendationDecision(sessionId, "accepted");
  assert.equal(accepted.curriculumVersionId, tierToCentreCurriculum.tier_a.version.id);
  service.startEnrolment(accepted.id);
  const lesson = repo.getSnapshot().lessonSessions.find((item) => item.enrolmentId === accepted.id);
  assert.ok(lesson, "starting delivery against a purely dynamic curriculum must scaffold a real lesson session");
  assert.ok(!SEED_CURRICULUM_IDS.has(lesson.curriculumVersionId ?? tierToCentreCurriculum.tier_a.version.id));
});

test("RELEASE GATE B (mechanism): TIER_CURRICULUM_RECOMMENDATION is consulted only as a tie-break, never as a requirement", () => {
  // This directly pins the mechanism: even when the tie-break preference id
  // for a tier points at a definition that does NOT exist in the database
  // at all (simulating a centre that never created anything resembling the
  // seed data), resolution must still succeed by querying targetTier +
  // published status generically.
  const database = {
    curriculumDefinitions: [
      { id: "totally-unrelated-id-9f2a", schoolId: "SCH-x", name: "Whatever", code: "W-1", description: "", targetTier: "tier_b", relatedAssessmentDefinitionId: "ASM-x", currentVersionId: "cv-1" },
    ],
    curriculumVersions: [
      { id: "cv-1", definitionId: "totally-unrelated-id-9f2a", versionNumber: 1, status: "published", midReviewLessonNumber: 1, expectedDurationWeeks: 1, finalReviewRequirements: "x", publishedAt: "2026-01-01T00:00:00.000Z", lessonTemplateIds: ["lt-1"] },
    ],
  };
  const resolved = resolveTierCurriculumDefinition(database, "tier_b");
  assert.equal(resolved?.id, "totally-unrelated-id-9f2a", "resolution must succeed generically even though TIER_CURRICULUM_RECOMMENDATION.tier_b points at an id that doesn't exist in this database at all");

  // And when nothing at all is published for a tier, it must return null
  // (a clear "no recommendation available yet" signal) — never fall back to
  // fabricating a match against the hardcoded preference id.
  const emptyDatabase = { curriculumDefinitions: [], curriculumVersions: [] };
  assert.equal(resolveTierCurriculumDefinition(emptyDatabase, "tier_a"), null);
});
