import assert from "node:assert/strict";
import test from "node:test";

import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { validateResourceTransition } from "../worker/domain-validation.ts";

function makeRuntime() {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  return { repo, service: new EduTrackService(repo, "STF-tan") };
}

test("a take-home note is a simple free-text record attached directly to a lesson", () => {
  const { repo, service } = makeRuntime();
  const note = service.addTakeHomeNote("ENR-j-2-LES-06", { note: "Name five objects and make one sentence for each." });
  assert.equal(note.studentId, "STU-0001");
  assert.equal(note.enrolmentId, "ENR-j-2");
  assert.equal(note.lessonSessionId, "ENR-j-2-LES-06");
  assert.equal(note.authorStaffId, "STF-tan");
  assert.equal(note.note, "Name five objects and make one sentence for each.");
  assert.equal(note.createdAt, note.updatedAt);
  assert.equal(repo.getSnapshot().activityRecords.filter((item) => item.entityId === note.id && item.type === "take_home_note_created").length, 1);
});

test("a lesson can carry more than one take-home note, each independently editable", () => {
  const { repo, service } = makeRuntime();
  const first = service.addTakeHomeNote("ENR-j-2-LES-06", { note: "Read the six target words aloud." });
  const second = service.addTakeHomeNote("ENR-j-2-LES-06", { note: "Practise counting to ten." });
  assert.equal(repo.getSnapshot().takeHomeNotes.length, 2);

  const updated = service.editTakeHomeNote(first.id, { note: "Read the six target words aloud twice." });
  assert.equal(updated.note, "Read the six target words aloud twice.");
  assert.equal(updated.id, first.id);
  assert.ok(updated.updatedAt >= first.updatedAt);
  assert.equal(repo.getSnapshot().takeHomeNotes.find((item) => item.id === second.id).note, "Practise counting to ten.");
  assert.equal(repo.getSnapshot().activityRecords.filter((item) => item.entityId === first.id && item.type === "take_home_note_updated").length, 1);
});

test("take-home notes carry no status, due date, or completion concept", () => {
  const { repo, service } = makeRuntime();
  const note = service.addTakeHomeNote("ENR-j-2-LES-06", { note: "Practice the lesson words." });
  const keys = Object.keys(note).sort();
  assert.deepEqual(keys, ["authorStaffId", "createdAt", "enrolmentId", "id", "lessonSessionId", "note", "studentId", "updatedAt"].sort());
  assert.equal(typeof service.addTakeHomeNote, "function");
  assert.equal(typeof service.editTakeHomeNote, "function");
  assert.equal(service.completeTakeHomeAssignment, undefined);
  assert.equal(service.createTakeHomeAssignment, undefined);
  assert.equal(service.updateTakeHomeAssignment, undefined);
  assert.ok(repo.getSnapshot().takeHomeNotes.length >= 1);
});

test("take-home notes cannot be added or edited for an upcoming or historical enrolment", () => {
  const { service } = makeRuntime();
  assert.throws(() => service.addTakeHomeNote("ENR-j-2-LES-08", { note: "Too early." }), /delivered/);
  assert.throws(() => service.addTakeHomeNote("ENR-j-1-LES-12", { note: "Historical change." }), /historical/i);
});

test("a take-home note rejects a lesson template from another curriculum version", () => {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const malformed = structuredClone(repo.getSnapshot());
  const session = malformed.lessonSessions.find((item) => item.id === "ENR-j-2-LES-07");
  const foreignTemplate = malformed.lessonTemplates.find((item) => item.curriculumVersionId === "CV-fcp-a-v3" && item.order === session.lessonOrder);
  assert.ok(session);
  assert.ok(foreignTemplate);
  session.lessonTemplateId = foreignTemplate.id;
  repo.replaceSnapshot(malformed);
  assert.throws(() => new EduTrackService(repo, "STF-tan").addTakeHomeNote(session.id, { note: "Practice this." }), /source lesson is not attached/);
});

test("take-home note text bounds reject oversized or empty text without mutation", () => {
  const { repo, service } = makeRuntime();
  assert.throws(() => service.addTakeHomeNote("ENR-j-2-LES-06", { note: "x".repeat(4001) }), /4000/);
  assert.throws(() => service.addTakeHomeNote("ENR-j-2-LES-06", { note: "   " }), /required/);
  assert.equal(repo.getSnapshot().takeHomeNotes.length, 0);
});

test("take-home note identity swaps fail the shared repository validation boundary", () => {
  const { repo, service } = makeRuntime();
  const note = service.addTakeHomeNote("ENR-j-2-LES-06", { note: "Keep the record exact." });
  const changed = {
    ...repo.getSnapshot(),
    takeHomeNotes: repo.getSnapshot().takeHomeNotes.map((item) => ({ ...item, studentId: "STU-0002" })),
  };
  assert.throws(() => validateResourceTransition(repo.getSnapshot(), changed, "assignments"), /Invalid Tuition360 domain transition/);
  assert.equal(note.studentId, "STU-0001");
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
  assert.equal(repo.getSnapshot().enrolments.find((item) => item.id === "ENR-j-2").status, "in_progress");
  assert.equal(repo.getSnapshot().enrolments.find((item) => item.id === "ENR-j-2").completedAt, null);
  assert.ok(service);
});
