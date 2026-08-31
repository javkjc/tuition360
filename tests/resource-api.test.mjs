import assert from "node:assert/strict";
import test from "node:test";
import { buildMutationAuditEvent, handleResourceRequest } from "../worker/resource-api.ts";

const environment = {
  DB: {},
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "portfolio.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "synthetic-audience",
};

test("resource APIs require an Access identity before reading D1", async () => {
  const response = await handleResourceRequest(
    new Request("https://portfolio.example.invalid/api/students"),
    environment,
    "students",
  );
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "authentication_required" });
});

test("resource mutations reject cross-origin requests before parsing client identity", async () => {
  const response = await handleResourceRequest(
    new Request("https://portfolio.example.invalid/api/students", {
      method: "PUT",
      body: JSON.stringify({ role: "SUPER_ADMIN", permissions: ["students.manage"] }),
    }),
    environment,
    "students",
  );
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "cross_origin_request" });
});

test("application mutation audit describes the changed report without retaining tokens", () => {
  const before = { reportVersions: [{ id: "RPV-synthetic", status: "draft" }], reportShares: [{ id: "SHR-synthetic", token: "secret-token" }] };
  const after = { reportVersions: [{ id: "RPV-synthetic", status: "current" }], reportShares: [{ id: "SHR-synthetic", token: "secret-token" }] };
  const event = buildMutationAuditEvent("reports", before, after);
  assert.equal(event.action, "REPORT_PUBLISHED");
  assert.deepEqual(event.target, { type: "reports", id: "RPV-synthetic" });
  assert.deepEqual(event.metadata, { changedRecordIds: ["RPV-synthetic"], changedRecordCount: 1 });
  assert.equal(JSON.stringify(event).includes("secret-token"), false);
});
