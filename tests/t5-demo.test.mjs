import assert from "node:assert/strict";
import test from "node:test";

import { createDemoRuntime } from "../app/data/demo-repository.ts";
import { getStudentProgress } from "../app/data/progress.ts";

test("demo progress states are deterministic and reset to the seed", () => {
  const runtime = createDemoRuntime();
  const early = getStudentProgress(runtime.repo.getSnapshot(), "STU-0004");
  const middle = getStudentProgress(runtime.repo.getSnapshot(), "STU-0001");
  const empty = getStudentProgress(runtime.repo.getSnapshot(), "STU-0003");
  const seededReady = getStudentProgress(runtime.repo.getSnapshot(), "STU-0005");
  const ready = getStudentProgress({
    ...runtime.repo.getSnapshot(),
    lessonSessions: runtime.repo.getSnapshot().lessonSessions.map((session) => session.enrolmentId === "ENR-j-2" ? { ...session, status: "completed" } : session),
  }, "STU-0001");
  assert.equal(early.currentEnrolment?.lessonsProgress.percent, 0);
  assert.equal(middle.currentEnrolment?.lessonsProgress.percent, 50);
  assert.equal(ready.currentEnrolment?.readyForReview, true);
  assert.equal(ready.currentEnrolment?.enrolment.status, "in_progress");
  assert.equal(seededReady.currentEnrolment?.lessonsProgress.percent, 100);
  assert.equal(seededReady.currentEnrolment?.journeyStage, "CURRICULUM_REVIEW");
  assert.equal(seededReady.currentEnrolment?.reviewProgress[0]?.review.status, "due");
  assert.equal(middle.historicalEnrolments.length, 1);
  assert.equal(empty.currentEnrolment, null);
  assert.equal(empty.historicalEnrolments.length, 0);

  runtime.repo.getSnapshot().lessonSessions[6].status = "completed";
  runtime.resetDemoData();
  const reset = getStudentProgress(runtime.repo.getSnapshot(), "STU-0001");
  assert.equal(reset.currentEnrolment?.lessonsProgress.percent, 50);
});
