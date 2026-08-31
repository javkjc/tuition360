import assert from "node:assert/strict";
import test from "node:test";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { handleStateRequest } from "../worker/state-api.ts";

function createFakeD1() {
  let row = null;
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              return sql.startsWith("SELECT") ? row : null;
            },
            async run() {
              if (sql.startsWith("INSERT")) {
                if (row) throw new Error("UNIQUE constraint failed");
                row = { snapshot_id: values[0], revision: values[1], payload: values[2] };
                return { meta: { changes: 1 } };
              }
              if (sql.startsWith("UPDATE")) {
                if (!row || row.revision !== values[4]) return { meta: { changes: 0 } };
                row = { snapshot_id: values[3], revision: values[0], payload: values[1] };
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
  };
}

test("state API fails closed until the reusable auth module is wired", async () => {
  const response = await handleStateRequest(new Request("http://localhost/api/state"), undefined);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "auth_module_not_integrated" });
});

test("state API delegates authorization to the reusable auth adapter", async () => {
  const response = await handleStateRequest(
    new Request("http://localhost/api/state"),
    undefined,
    { authorize: async () => Response.json({ error: "denied" }, { status: 403 }) },
  );
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "denied" });
});

test("authorized state API reads and writes the D1 snapshot with revision checks", async () => {
  const database = createFakeD1();
  const authModule = { authorize: async () => null };
  const initial = await handleStateRequest(new Request("http://localhost/api/state"), database, authModule);
  assert.equal(initial.status, 200);
  assert.equal((await initial.json()).revision, 0);

  const payload = buildSeedDatabase();
  const saved = await handleStateRequest(
    new Request("http://localhost/api/state", { method: "PUT", headers: { Origin: "http://localhost" }, body: JSON.stringify({ expectedRevision: 0, payload }) }),
    database,
    authModule,
  );
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { revision: 1 });

  const loaded = await handleStateRequest(new Request("http://localhost/api/state"), database, authModule);
  assert.equal(loaded.status, 200);
  assert.deepEqual((await loaded.json()).payload, payload);

  const stale = await handleStateRequest(
    new Request("http://localhost/api/state", { method: "PUT", headers: { Origin: "http://localhost" }, body: JSON.stringify({ expectedRevision: 0, payload }) }),
    database,
    authModule,
  );
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { error: "state_conflict", revision: 1 });
});
