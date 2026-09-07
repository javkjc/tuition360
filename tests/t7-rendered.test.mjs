import assert from "node:assert/strict";
import test from "node:test";

async function render(path) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(new Request(new URL(path, "http://localhost"), { headers: { accept: "text/html" } }), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
    waitUntil() {},
    passThroughOnException() {},
  });
}

test("completed curriculum review exposes a staff-only exact-version next-curriculum action", async () => {
  const response = await render("/students/STU-0001/reviews/REV-j-e1-final");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Next curriculum version/);
  assert.match(html, /Start next curriculum/);
  assert.match(html, /Select a published curriculum version/);
  assert.match(html, /View report/);
  assert.match(html, /Share report/);
});
