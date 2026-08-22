import assert from "node:assert/strict";
import test from "node:test";
import { getMillisecondsToTimezoneMidnight } from "../app/lib/timezone.ts";

test("schedules the Singapore dashboard refresh across midnight", () => {
  const justBeforeMidnight = new Date("2026-08-20T15:59:30.000Z");
  const delay = getMillisecondsToTimezoneMidnight("Asia/Singapore", justBeforeMidnight);
  assert.equal(delay, 31_000);
});
