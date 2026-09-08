import assert from "node:assert/strict";
import test from "node:test";

import { createDemoRuntime } from "../app/data/demo-repository.ts";

test("demo supports adding, reloading, editing, history, and reset for take-home notes", async () => {
  const runtime = createDemoRuntime();
  const initial = structuredClone(runtime.repo.getSnapshot());
  const lesson = initial.lessonSessions.find((item) => item.status === "current");
  const created = await runtime.service.addTakeHomeNote(lesson.id, { note: "Read the target words aloud." });
  assert.equal(runtime.repo.getSnapshot().takeHomeNotes.length, 1);
  const reloaded = runtime.repo.getSnapshot().takeHomeNotes.find((item) => item.id === created.id);
  assert.ok(reloaded);
  const updated = await runtime.service.editTakeHomeNote(reloaded.id, { note: "Read the target words aloud twice." });
  assert.equal(updated.note, "Read the target words aloud twice.");
  assert.equal(runtime.repo.getSnapshot().takeHomeNotes[0].note, "Read the target words aloud twice.");
  assert.equal(runtime.repo.getSnapshot().activityRecords.filter((item) => item.entityId === updated.id).length, 2);
  runtime.resetDemoData();
  assert.deepEqual(runtime.repo.getSnapshot(), initial);
});
