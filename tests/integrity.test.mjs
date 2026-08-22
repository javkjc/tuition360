import assert from "node:assert/strict";
import test from "node:test";
import { getProgrammeForTier, lessonSet, reportRows } from "../app/lib/demoData.ts";

test("Tier A records use the published 16-lesson programme contract", () => {
  assert.deepEqual(getProgrammeForTier("Tier A"), { name: "Advanced Communication Programme", code: "ACP-C", lessons: 16 });
  assert.equal(lessonSet(0, 1, 16).length, 16);
  assert.equal(lessonSet(16, 17, 16).filter((lesson) => lesson.status === "completed").length, 16);
});

test("report rows retain their historical score snapshots", () => {
  const completion = reportRows.find((report) => report.type === "Curriculum Completion");
  assert.equal(completion?.id, "STU-0004");
  assert.equal(completion?.snapshot.overall, 82);
  assert.equal(completion?.snapshot.categories?.motorSkills, 80);
});
