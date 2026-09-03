import assert from "node:assert/strict";
import test from "node:test";
import { handleStateRequest } from "../worker/state-api.ts";

test("state API is gone for reads and writes", async () => {
  const get = await handleStateRequest(new Request("http://localhost/api/state"));
  const put = await handleStateRequest(new Request("http://localhost/api/state", { method: "PUT" }));
  assert.equal(get.status, 410);
  assert.equal(put.status, 410);
  assert.deepEqual(await get.json(), { error: "state_api_gone" });
  assert.deepEqual(await put.json(), { error: "state_api_gone" });
});
