// N2 operational work queue — real-path (service/repository) classification
// and state-transition tests. Mirrors tests/t8-workflow-handoffs.test.mjs's
// approach: drive real EduTrackService mutations over the seeded domain
// database and assert the derived work-queue projection changes exactly as
// the underlying domain state changes — never just against a static fixture.

import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import {
  buildWorkQueue,
  filterWorkQueue,
  visibleWorkQueue,
  visibleWorkQueueForClient,
} from "../app/data/work-queue.ts";

function makeRuntime(seed = buildSeedDatabase()) {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(seed));
  return { repo, service: new EduTrackService(repo, "STF-tan") };
}

function itemsFor(items, studentId) {
  return items.filter((item) => item.studentId === studentId);
}

// ---------------------------------------------------------------------------
// Classification against the known seed fixture (student states pinned and
// already exercised by t8-workflow-handoffs.test.mjs's getStudentPrimaryAction
// coverage, reused here rather than re-deriving a parallel set of facts).
// ---------------------------------------------------------------------------

test("classification: mid-review-ready student produces a reviews work item", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const item = itemsFor(items, "STU-0001").find((entry) => entry.category === "reviews");
  assert.ok(item, "STU-0001 should have a reviews work item (mid review ready)");
  assert.equal(item.actionLabel, "Start mid review");
  assert.equal(item.priority, 20);
  assert.equal(item.requiredPermission, "reviews.manage");
});

test("classification: recommendation awaiting a parent decision produces a parent_decision item", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const item = itemsFor(items, "STU-0002").find((entry) => entry.category === "parent_decision");
  assert.ok(item, "STU-0002 should have a parent_decision work item");
  assert.equal(item.priority, 30);
  assert.equal(item.requiredPermission, "parent_reports.manage");
});

test("classification: a student with no screening at all produces no work item (not actionable backlog, not urgent)", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  assert.equal(itemsFor(items, "STU-0003").length, 0);
});

test("classification: parent-accepted, delivery-not-started produces a lesson_delivery item", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const item = itemsFor(items, "STU-0004").find((entry) => entry.category === "lesson_delivery");
  assert.ok(item, "STU-0004 should have a lesson_delivery work item (start_curriculum)");
  assert.equal(item.priority, 10);
});

test("classification: final-review-ready student produces a reviews item", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const item = itemsFor(items, "STU-0005").find((entry) => entry.category === "reviews");
  assert.ok(item);
  assert.equal(item.actionLabel, "Start final review");
});

test("classification: a current report with no share at all produces a 'Share report' item", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const item = items.find((entry) => entry.id === "reports:RPV-j-comp-v1");
  assert.ok(item, "STU-0001's unshared completion report should need sharing");
  assert.equal(item.actionLabel, "Share report");
  assert.equal(item.studentId, "STU-0001");
});

test("classification: a current report whose only share has expired produces a 'Re-share report' item, not 'Share report'", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const item = items.find((entry) => entry.id === "reports:RPV-k-comp-v1");
  assert.ok(item, "STU-0004's expired-share completion report should need a deliberate re-share");
  assert.equal(item.actionLabel, "Manage share");
  assert.match(item.reason, /no longer active/);
  // Seed share SHR-k-comp is stored as status "viewed" with an expiresAt in
  // the past (lazily expired, not yet written back). The displayed status
  // must reflect the truthful, derived state — not the raw stored value —
  // or the item reads as "Share viewed" (i.e. still live) right next to a
  // reason saying the share is no longer active.
  assert.equal(item.status, "Share expired");
});

test("classification: a report with an active share produces no report work item", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  assert.equal(items.find((entry) => entry.id === "reports:RPV-j-mid-v2"), undefined, "actively-shared mid report needs no action");
  assert.equal(items.find((entry) => entry.id === "reports:RPV-m-scr-v1"), undefined, "actively-shared screening report needs no action");
});

test("classification: no draft curriculum versions in the seed produces no curriculum work items", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  assert.equal(items.filter((entry) => entry.category === "curriculum").length, 0);
});

test("classification: a draft curriculum version produces a curriculum work item with no fabricated reference date", () => {
  const seed = buildSeedDatabase();
  const draftVersion = { ...seed.curriculumVersions[0], id: "CV-test-draft", status: "draft", publishedAt: null, versionNumber: 99 };
  const items = buildWorkQueue({ ...seed, curriculumVersions: [...seed.curriculumVersions, draftVersion] });
  const item = items.find((entry) => entry.id === "curriculum:CV-test-draft");
  assert.ok(item);
  assert.equal(item.priority, 60);
  assert.equal(item.referenceDate, null, "no due date exists for a draft curriculum version — none must be fabricated");
  assert.equal(item.requiredPermission, "curricula.manage");
});

test("items are returned in deterministic priority order", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  for (let index = 1; index < items.length; index += 1) {
    assert.ok(items[index].priority >= items[index - 1].priority, "priority must be non-decreasing across the returned list");
  }
});

// ---------------------------------------------------------------------------
// Real state-transition journeys — the item must appear/disappear exactly as
// the underlying domain state actually changes via real service mutations.
// ---------------------------------------------------------------------------

test("journey: completing a screening removes the screening item and a parent-decision item appears", () => {
  const { repo, service } = makeRuntime();
  const studentId = "STU-0003"; // has no screening at all in the seed
  const sessionId = service.startScreening(studentId, "STF-tan");

  const beforeItems = buildWorkQueue(repo.getSnapshot());
  assert.ok(itemsFor(beforeItems, studentId).some((item) => item.category === "screening"), "draft screening should surface a screening work item");
  assert.equal(itemsFor(beforeItems, studentId).some((item) => item.category === "parent_decision"), false);

  service.completeScreening(sessionId, ["55", "65", "60", "62"], "Cooperative session.");

  const afterItems = buildWorkQueue(repo.getSnapshot());
  assert.equal(itemsFor(afterItems, studentId).some((item) => item.category === "screening"), false, "screening item must disappear once completed");
  assert.ok(itemsFor(afterItems, studentId).some((item) => item.category === "parent_decision"), "a parent-decision item must appear once the recommendation report is published");
});

test("journey: parent acceptance flips the item from parent_decision to lesson_delivery", () => {
  const { repo, service } = makeRuntime();
  const studentId = "STU-0003";
  const sessionId = service.startScreening(studentId, "STF-tan");
  service.completeScreening(sessionId, ["55", "65", "60", "62"], "Cooperative session.");

  const beforeDecision = buildWorkQueue(repo.getSnapshot());
  assert.ok(itemsFor(beforeDecision, studentId).some((item) => item.category === "parent_decision"));

  service.recordRecommendationDecision(sessionId, "accepted");

  const afterDecision = buildWorkQueue(repo.getSnapshot());
  assert.equal(itemsFor(afterDecision, studentId).some((item) => item.category === "parent_decision"), false, "parent_decision item must disappear once decided");
  const lessonItem = itemsFor(afterDecision, studentId).find((item) => item.category === "lesson_delivery");
  assert.ok(lessonItem, "a lesson_delivery item must appear once the parent accepts");
  assert.equal(lessonItem.actionLabel, "Start curriculum");
});

test("journey: completing a mid review removes the reviews item; delivery continues if lessons remain", () => {
  const { repo, service } = makeRuntime();
  const studentId = "STU-0001";
  const beforeItems = buildWorkQueue(repo.getSnapshot());
  assert.ok(itemsFor(beforeItems, studentId).some((item) => item.category === "reviews"), "mid review should be ready per seed state");

  service.startReview("REV-j-e2-mid", 1);
  const inProgressRevision = repo.getSnapshot().reviews.find((item) => item.id === "REV-j-e2-mid").revision;
  service.completeReview("REV-j-e2-mid", ["70", "70", "70", "70"], "Progressing well.", { outcome: "progressing", recommendation: "Continue lessons.", expectedRevision: inProgressRevision });

  const afterItems = buildWorkQueue(repo.getSnapshot());
  assert.equal(itemsFor(afterItems, studentId).some((item) => item.category === "reviews" && item.id.endsWith(studentId)), false);
  const lessonItem = itemsFor(afterItems, studentId).find((item) => item.category === "lesson_delivery");
  assert.ok(lessonItem, "delivery should resume with a continue_lesson item since more lessons remain after the mid review");
  assert.equal(lessonItem.actionLabel, "Continue lesson");
});

test("journey: completing the final review produces an unshared-report item; sharing it removes that item; revoking the share reintroduces it as a re-share item", () => {
  const studentId = "STU-0005";
  const seed = buildSeedDatabase();
  // STU-0005 has no guardian in the base fixture — add one so this journey can exercise sharing.
  const seedWithGuardian = {
    ...seed,
    guardians: [...seed.guardians, { id: "GRD-r", name: "Test Guardian", relationship: "parent", email: "test-guardian@example.invalid", phone: "+65 0000 0000", status: "active" }],
    studentGuardians: [...seed.studentGuardians, { studentId, guardianId: "GRD-r", isPrimary: true, createdAt: "2026-08-01T09:00:00.000Z" }],
  };
  const { repo, service } = makeRuntime(seedWithGuardian);
  service.startReview("REV-r-e1-final", 1);
  const inProgressRevision = repo.getSnapshot().reviews.find((item) => item.id === "REV-r-e1-final").revision;
  service.completeReview("REV-r-e1-final", ["80", "80", "80", "80"], "Excellent final outcome.", { outcome: "completed", recommendation: "Ready for the next curriculum.", expectedRevision: inProgressRevision });

  const afterCompletion = buildWorkQueue(repo.getSnapshot());
  assert.equal(itemsFor(afterCompletion, studentId).some((item) => item.category === "reviews"), false, "reviews item must disappear once the final review completes");
  const reportItem = itemsFor(afterCompletion, studentId).find((item) => item.category === "reports");
  assert.ok(reportItem, "the newly-published final report must need sharing");
  assert.equal(reportItem.actionLabel, "Share report");

  const guardianId = repo.getSnapshot().studentGuardians.find((link) => link.studentId === studentId)?.guardianId;
  assert.ok(guardianId, "seed fixture must provide a guardian to share with");
  const share = service.createReportShare(reportItem.id.replace("reports:", ""), guardianId);

  const afterShare = buildWorkQueue(repo.getSnapshot());
  assert.equal(itemsFor(afterShare, studentId).some((item) => item.category === "reports"), false, "report item must disappear once actively shared");

  service.revokeReportShare(share.id);

  const afterRevoke = buildWorkQueue(repo.getSnapshot());
  const reshareItem = itemsFor(afterRevoke, studentId).find((item) => item.category === "reports");
  assert.ok(reshareItem, "revoking the only share must reintroduce a report work item");
  assert.equal(reshareItem.actionLabel, "Manage share");
});

test("journey: publishing a draft curriculum version removes its work item", () => {
  const seed = buildSeedDatabase();
  const template = { id: "LT-test-draft-2-01", curriculumVersionId: "CV-test-draft-2", order: 1, title: "Lesson 1", overview: "", objectives: [], plannedActivities: [] };
  const draftVersion = { ...seed.curriculumVersions[0], id: "CV-test-draft-2", status: "draft", publishedAt: null, versionNumber: 99, midReviewLessonNumber: 1, lessonTemplateIds: [template.id] };
  const { repo, service } = makeRuntime({
    ...seed,
    curriculumVersions: [...seed.curriculumVersions, draftVersion],
    lessonTemplates: [...seed.lessonTemplates, template],
  });

  const before = buildWorkQueue(repo.getSnapshot());
  assert.ok(before.some((item) => item.id === "curriculum:CV-test-draft-2"));

  service.publishCurriculumVersion("CV-test-draft-2");

  const after = buildWorkQueue(repo.getSnapshot());
  assert.equal(after.some((item) => item.id === "curriculum:CV-test-draft-2"), false, "curriculum item must disappear once published");
});

// ---------------------------------------------------------------------------
// Permission-aware visibility — UI filtering, not security (the API remains
// authoritative; see tests/work-queue-api.test.mjs for the enforced side).
// ---------------------------------------------------------------------------

test("visibleWorkQueue hides items whose required permission is not granted", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const withoutCurricula = visibleWorkQueue(items, ["dashboard.read", "reviews.manage", "reports.read", "parent_reports.manage", "enrolments.manage"]);
  assert.equal(withoutCurricula.some((item) => item.requiredPermission === "curricula.manage"), false);
  assert.ok(withoutCurricula.some((item) => item.requiredPermission === "reviews.manage"), "granted permissions must still show their items");
});

test("visibleWorkQueueForClient: demo mode shows every item regardless of the permission list (matches useTuition360Permission's own demo convention)", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const demoVisible = visibleWorkQueueForClient(items, "demo", []);
  assert.equal(demoVisible.length, items.length);
});

test("visibleWorkQueueForClient: production mode hides everything while permissions are still loading (null)", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const loading = visibleWorkQueueForClient(items, "production", null);
  assert.equal(loading.length, 0);
});

test("filterWorkQueue narrows to exactly one category and 'all' returns every item", () => {
  const items = buildWorkQueue(buildSeedDatabase());
  const reviewsOnly = filterWorkQueue(items, "reviews");
  assert.ok(reviewsOnly.length > 0);
  assert.ok(reviewsOnly.every((item) => item.category === "reviews"));
  assert.equal(filterWorkQueue(items, "all").length, items.length);
});

// ---------------------------------------------------------------------------
// Cross-student isolation — no item ever mixes data between students.
// ---------------------------------------------------------------------------

test("every work item's studentInitial matches the actual student record it points at", () => {
  const seed = buildSeedDatabase();
  const items = buildWorkQueue(seed);
  for (const item of items) {
    if (!item.studentId) continue;
    const student = seed.students.find((entry) => entry.id === item.studentId);
    assert.ok(student, `work item ${item.id} references a real student`);
    assert.equal(item.studentInitial, student.initial, `work item ${item.id} must carry its own student's initial, never another student's`);
  }
});

test("buildWorkQueue takes no repository/service argument — it cannot re-query beyond the scoped snapshot it is handed", () => {
  assert.equal(buildWorkQueue.length, 1);
});
