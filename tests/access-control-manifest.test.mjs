import assert from "node:assert/strict";
import test from "node:test";

import {
  TUITION360_ACCESS_CONTROL,
  TUITION360_APPLICATION_REGISTRATION,
} from "../worker/integration/access-control/application-manifest.ts";

test("Tuition360 application manifest exposes the required permission keys", () => {
  const permissionKeys = TUITION360_APPLICATION_REGISTRATION.permissions.map((permission) => permission.key);
  assert.deepEqual(permissionKeys, [
    "dashboard.read",
    "students.read",
    "students.manage",
    "screenings.read",
    "screenings.manage",
    "curricula.read",
    "curricula.manage",
    "enrolments.read",
    "enrolments.manage",
    "lessons.read",
    "lessons.manage",
    "take_home_notes.read",
    "take_home_notes.manage",
    "reviews.read",
    "reviews.manage",
    "reports.read",
    "reports.manage",
    "reports.publish",
    "parent_reports.manage",
    "administration.manage",
  ]);
});

test("the reusable registry supplies system permissions and validates default role references", () => {
  const keys = new Set(TUITION360_ACCESS_CONTROL.permissions.map((permission) => permission.key));
  assert.ok(keys.has("app.access"));
  assert.ok(keys.has("users.manage"));
  assert.ok(TUITION360_ACCESS_CONTROL.permissions.some((permission) => permission.source === "APPLICATION"));
  for (const role of TUITION360_ACCESS_CONTROL.defaultRoles) {
    for (const permission of role.permissions) assert.ok(keys.has(permission));
  }
});

test("default roles are application-owned and preserve SUPER_ADMIN as a system concern", () => {
  assert.deepEqual(
    TUITION360_ACCESS_CONTROL.defaultRoles.map((role) => role.key),
    ["CENTRE_ADMIN", "TEACHER"],
  );
  assert.ok(TUITION360_ACCESS_CONTROL.defaultRoles.every((role) => role.permissions.length > 0));
  assert.equal("SUPER_ADMIN" in TUITION360_ACCESS_CONTROL, false);
});
