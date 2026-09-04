import assert from "node:assert/strict";
import test from "node:test";

import { handleT2Request, screeningMutationPermissions } from "../worker/t2-api.ts";
import { handleLessonRequest, lessonMutationPermissions } from "../worker/lesson-api.ts";

const environment = {
  DB: {},
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

test("Lesson command permissions match their remaining side effects", () => {
  assert.deepEqual(lessonMutationPermissions("start"), ["lessons.manage", "enrolments.manage"]);
  assert.deepEqual(lessonMutationPermissions("complete"), ["lessons.manage"]);
  assert.deepEqual(lessonMutationPermissions("progress"), ["lessons.manage"]);
});

test("T2 screening reads require the reusable auth boundary", async () => {
  const response = await handleT2Request(new Request("https://tuition.example.invalid/api/screenings"), environment);
  assert.equal(response?.status, 401);
  assert.deepEqual(await response?.json(), { error: "authentication_required" });
});

test("T2 screening mutations authorize before parsing spoofable identity fields", async () => {
  const response = await handleT2Request(new Request("https://tuition.example.invalid/api/screenings", {
    method: "POST",
    headers: { Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ role: "SUPER_ADMIN", permissions: ["screenings.manage"], screening: { studentId: "STU-0001" } }),
  }), environment);
  assert.equal(response?.status, 401);
  assert.deepEqual(await response?.json(), { error: "authentication_required" });
});

test("T2 recommendation decisions reject cross-origin requests before domain work", async () => {
  const response = await handleT2Request(new Request("https://tuition.example.invalid/api/screenings/SES-1/decision", {
    method: "POST",
    headers: { Origin: "https://evil.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ decision: "accepted", expectedRevision: 0 }),
  }), environment);
  assert.equal(response?.status, 403);
  assert.deepEqual(await response?.json(), { error: "cross_origin_request" });
});

test("T2 completion and acceptance require the enrolment side-effect permission", () => {
  assert.deepEqual(screeningMutationPermissions("complete"), ["screenings.manage", "enrolments.manage"]);
  assert.deepEqual(screeningMutationPermissions("decision"), ["screenings.manage", "enrolments.manage"]);
  assert.deepEqual(screeningMutationPermissions(null), ["screenings.manage"]);
});

test("Lesson reads and mutations require their typed permissions and never trust spoofed actors", async () => {
  const read = await handleLessonRequest(new Request("https://tuition.example.invalid/api/lessons"), environment, []);
  assert.equal(read?.status, 401);
  assert.deepEqual(await read?.json(), { error: "authentication_required" });

  const mutation = await handleLessonRequest(new Request("https://tuition.example.invalid/api/lessons/ENR-j-2-LES-07", {
    method: "PATCH",
    headers: { Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ actorId: "spoofed", permissions: ["lessons.manage"], expectedRevisions: { lessons: 0, enrolments: 0 }, lesson: { activitiesConducted: [], teacherObservations: "spoofed" } }),
  }), environment, ["ENR-j-2-LES-07"]);
  assert.equal(mutation?.status, 401);
  assert.deepEqual(await mutation?.json(), { error: "authentication_required" });
});

test("generic Lesson PUT is retired", async () => {
  const response = await handleLessonRequest(new Request("https://tuition.example.invalid/api/lessons/ENR-j-2-LES-07", { method: "PUT" }), environment, ["ENR-j-2-LES-07"]);
  assert.equal(response?.status, 410);
  assert.equal(response?.headers.get("Allow"), "GET, POST, PATCH");
});
