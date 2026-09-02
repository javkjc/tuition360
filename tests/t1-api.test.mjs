import assert from "node:assert/strict";
import test from "node:test";

import { handleT1Request } from "../worker/t1-api.ts";

const environment = {
  DB: {},
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

test("T1 reads require the reusable auth boundary", async () => {
  const response = await handleT1Request(new Request("https://tuition.example.invalid/api/students"), environment);
  assert.equal(response?.status, 401);
  assert.deepEqual(await response?.json(), { error: "authentication_required" });
});

test("T1 mutations authorize before parsing a spoofable request body", async () => {
  const response = await handleT1Request(new Request("https://tuition.example.invalid/api/students", {
    method: "POST",
    headers: { Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ role: "SUPER_ADMIN", permissions: ["students.manage"], student: { name: "Spoofed" } }),
  }), environment);
  assert.equal(response?.status, 401);
  assert.deepEqual(await response?.json(), { error: "authentication_required" });
});

test("T1 mutation origins fail closed before application work", async () => {
  const response = await handleT1Request(new Request("https://tuition.example.invalid/api/enrolments", {
    method: "POST",
    headers: { Origin: "https://evil.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ enrolment: { studentId: "STU-0001" } }),
  }), environment);
  assert.equal(response?.status, 403);
  assert.deepEqual(await response?.json(), { error: "cross_origin_request" });
});
