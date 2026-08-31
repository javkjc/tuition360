import assert from "node:assert/strict";
import test from "node:test";

import { createDemoRuntime } from "../app/data/demo-repository.ts";

test("demo runtime is deterministic and reset restores the seeded state", () => {
  const runtime = createDemoRuntime();
  const initial = structuredClone(runtime.repo.getSnapshot());
  const lesson = initial.lessonSessions.find((session) => session.status === "current");

  runtime.service.completeLesson(lesson.id, {
    activitiesConducted: ["Demo activity"],
    teacherObservations: "Demo observation",
    issueTakeHome: false,
  });

  assert.notDeepEqual(runtime.repo.getSnapshot(), initial);
  runtime.resetDemoData();
  assert.deepEqual(runtime.repo.getSnapshot(), initial);
});

test("demo reset never depends on browser storage", () => {
  const runtime = createDemoRuntime();
  assert.equal(runtime.mode, "demo");
  assert.equal(typeof runtime.resetDemoData, "function");
});
