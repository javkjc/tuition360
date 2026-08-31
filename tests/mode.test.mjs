import assert from "node:assert/strict";
import test from "node:test";

import {
  getTuition360Mode,
  isDemoMode,
  parseTuition360Mode,
} from "../app/lib/runtime/mode.ts";

test("mode parsing is explicit and fails closed to demo for local use", () => {
  assert.equal(parseTuition360Mode("production"), "production");
  assert.equal(parseTuition360Mode("demo"), "demo");
  assert.equal(parseTuition360Mode(undefined), "demo");
  assert.equal(parseTuition360Mode("unexpected"), "demo");
  assert.equal(getTuition360Mode("production"), "production");
  assert.equal(isDemoMode("demo"), true);
  assert.equal(isDemoMode("production"), false);
});
