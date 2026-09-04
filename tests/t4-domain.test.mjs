import assert from "node:assert/strict";
import test from "node:test";

import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { enrolmentDetail } from "../app/data/selectors.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { validateResourceTransition } from "../worker/domain-validation.ts";

function makeRuntime() {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  return { repo, service: new EduTrackService(repo, "STF-tan") };
}

test("take-home work is a separate lesson-linked record with derived ownership", () => {
  const { repo, service } = makeRuntime();
  const assignment = service.createTakeHomeAssignment("ENR-j-2-LES-06", {
    title: "Practice at home",
    instructions: "Name five objects and make one sentence for each.",
    summary: "Repeat on three days.",
  });
  assert.equal(assignment.studentId, "STU-0001");
  assert.equal(assignment.enrolmentId, "ENR-j-2");
  assert.equal(assignment.lessonSessionId, "ENR-j-2-LES-06");
  assert.equal(assignment.status, "assigned");
  assert.equal(assignment.assignedByStaffId, "STF-tan");
  assert.equal(repo.getSnapshot().enrolments.find((item) => item.id === "ENR-j-2").status, "in_progress");
  assert.equal(repo.getSnapshot().lessonSessions.find((item) => item.id === "ENR-j-2-LES-06").takeHome, null);
  assert.equal(repo.getSnapshot().activityRecords.filter((item) => item.entityId === assignment.id && item.type === "take_home_created").length, 1);
});

test("take-home lifecycle uses revisions and repeated completion is idempotent", () => {
  const { repo, service } = makeRuntime();
  const created = service.createTakeHomeAssignment("ENR-j-2-LES-06", { instructions: "Read the six target words aloud." });
  const updated = service.updateTakeHomeAssignment(created.id, { instructions: "Read the six target words aloud twice.", expectedRevision: 1 });
  assert.equal(updated.revision, 2);
  assert.throws(() => service.updateTakeHomeAssignment(created.id, { instructions: "Stale overwrite", expectedRevision: 1 }), /stale/i);
  assert.equal(service.completeTakeHomeAssignment(created.id, 2), true);
  const completed = structuredClone(repo.getSnapshot());
  assert.equal(service.completeTakeHomeAssignment(created.id, 2), true);
  assert.deepEqual(repo.getSnapshot(), completed);
  assert.equal(completed.takeHomeAssignments.find((item) => item.id === created.id).status, "completed");
  assert.throws(() => service.updateTakeHomeAssignment(created.id, { instructions: "No overwrite", expectedRevision: 3 }), /read only/i);
});

test("take-home work cannot be duplicated or assigned to an upcoming or historical enrolment", () => {
  const { service } = makeRuntime();
  service.createTakeHomeAssignment("ENR-j-2-LES-06", { instructions: "Practice the lesson words." });
  assert.throws(() => service.createTakeHomeAssignment("ENR-j-2-LES-06", { instructions: "Second copy." }), /already exists/i);
  assert.throws(() => service.createTakeHomeAssignment("ENR-j-2-LES-08", { instructions: "Too early." }), /delivered/i);
  assert.throws(() => service.createTakeHomeAssignment("ENR-j-1-LES-12", { instructions: "Historical change." }), /historical/i);
});

test("take-home work rejects a lesson template from another curriculum version", () => {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const malformed = structuredClone(repo.getSnapshot());
  const session = malformed.lessonSessions.find((item) => item.id === "ENR-j-2-LES-07");
  const foreignTemplate = malformed.lessonTemplates.find((item) => item.curriculumVersionId === "CV-fcp-a-v3" && item.order === session.lessonOrder);
  assert.ok(session);
  assert.ok(foreignTemplate);
  session.lessonTemplateId = foreignTemplate.id;
  repo.replaceSnapshot(malformed);
  assert.throws(() => new EduTrackService(repo, "STF-tan").createTakeHomeAssignment(session.id, { instructions: "Practice this." }), /source lesson is not attached/);
});

test("take-home input bounds reject oversized requests without mutation", () => {
  const { repo, service } = makeRuntime();
  assert.throws(() => service.createTakeHomeAssignment("ENR-j-2-LES-06", { instructions: "x".repeat(6001) }), /6000/);
  assert.throws(() => service.createTakeHomeAssignment("ENR-j-2-LES-06", { title: "x".repeat(161), instructions: "valid" }), /160/);
  assert.throws(() => service.createTakeHomeAssignment("ENR-j-2-LES-06", { instructions: "valid", summary: "x".repeat(1201) }), /1200/);
  assert.equal(repo.getSnapshot().takeHomeAssignments.length, 0);
});

test("assignment identity swaps fail the shared repository validation boundary", () => {
  const { repo, service } = makeRuntime();
  const assignment = service.createTakeHomeAssignment("ENR-j-2-LES-06", { instructions: "Keep the record exact." });
  const changed = {
    ...repo.getSnapshot(),
    takeHomeAssignments: repo.getSnapshot().takeHomeAssignments.map((item) => ({ ...item, studentId: "STU-0002" })),
  };
  assert.throws(() => validateResourceTransition(repo.getSnapshot(), changed, "assignments"), /Invalid Tuition360 domain transition/);
  assert.equal(assignment.studentId, "STU-0001");
});

test("direct active assignment edits require the next revision", () => {
  const { repo, service } = makeRuntime();
  const assignment = service.createTakeHomeAssignment("ENR-j-2-LES-06", { instructions: "Revision-protected work." });
  const changed = {
    ...repo.getSnapshot(),
    takeHomeAssignments: repo.getSnapshot().takeHomeAssignments.map((item) => ({ ...item, instructions: "Unversioned overwrite." })),
  };
  assert.throws(() => validateResourceTransition(repo.getSnapshot(), changed, "assignments"), /Invalid Tuition360 domain transition/);
  assert.equal(repo.getSnapshot().takeHomeAssignments.find((item) => item.id === assignment.id).instructions, "Revision-protected work.");
});

test("all lessons can reach 100 percent while the enrolment remains in progress", () => {
  const { repo, service } = makeRuntime();
  const before = repo.getSnapshot();
  repo.replaceSnapshot({
    ...before,
    lessonSessions: before.lessonSessions.map((lesson) => lesson.enrolmentId === "ENR-j-2"
      ? { ...lesson, status: "completed", conductedAt: lesson.conductedAt ?? "2026-09-01T00:00:00.000Z" }
      : lesson),
  });
  assert.equal(enrolmentDetail(repo.getSnapshot(), repo.getSnapshot().enrolments.find((item) => item.id === "ENR-j-2")).progressPercent, 100);
  assert.equal(repo.getSnapshot().enrolments.find((item) => item.id === "ENR-j-2").status, "in_progress");
  assert.equal(repo.getSnapshot().enrolments.find((item) => item.id === "ENR-j-2").completedAt, null);
  assert.ok(service);
});
