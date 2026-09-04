import assert from "node:assert/strict";
import test from "node:test";

import { createDemoRuntime } from "../app/data/demo-repository.ts";

test("demo supports create, reload, update, complete, history, and reset", async () => {
  const runtime = createDemoRuntime();
  const initial = structuredClone(runtime.repo.getSnapshot());
  const lesson = initial.lessonSessions.find((item) => item.status === "current");
  const created = await runtime.service.createTakeHomeAssignment(lesson.id, { title: "Demo practice", instructions: "Read the target words aloud." });
  assert.equal(runtime.repo.getSnapshot().takeHomeAssignments.length, 1);
  const reloaded = runtime.repo.getSnapshot().takeHomeAssignments.find((item) => item.id === created.id);
  assert.ok(reloaded);
  const updated = await runtime.service.updateTakeHomeAssignment(reloaded.id, { instructions: "Read the target words aloud twice.", expectedRevision: reloaded.revision });
  assert.equal(updated.instructions, "Read the target words aloud twice.");
  await runtime.service.completeTakeHomeAssignment(updated.id, updated.revision);
  assert.equal(runtime.repo.getSnapshot().takeHomeAssignments[0].status, "completed");
  assert.equal(runtime.repo.getSnapshot().activityRecords.filter((item) => item.entityId === updated.id).length, 3);
  runtime.resetDemoData();
  assert.deepEqual(runtime.repo.getSnapshot(), initial);
});

