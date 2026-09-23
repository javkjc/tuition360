import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

test("the curriculum library's empty state distinguishes 'nothing defined yet' from 'no search match', instead of always implying a search was run", async () => {
  const source = await readFile(new URL("../app/components/CurriculumView.tsx", import.meta.url), "utf8");
  assert.match(source, /query\.trim\(\) \? "No curricula match your search\." : "No curricula defined yet/);
});

test("'Conduct this review' is disabled and explains why when the review is not yet ready, instead of a click-to-fail round trip", async () => {
  // No seeded fixture sits in a not-ready draft-free state (the seed's due
  // reviews are all exactly at their eligible boundary), so this is
  // asserted at the source level, same as the mid-review outcome check
  // below.
  const source = await readFile(new URL("../app/components/ReviewsView.tsx", import.meta.url), "utf8");
  assert.match(source, /disabled=\{!reviewReady\}/);
  assert.match(source, /Not ready yet — due after lesson/);
});

test("mid-review draft scoring never offers the final-only 'Curriculum completed' outcome, since it has no completion effect there", async () => {
  // A draft review-scoring form only exists once a review is started
  // (service.startReview), so there is no static seed fixture to render
  // this against directly. Assert the source-level guard instead — the
  // same pattern t5-rendered.test.mjs uses for JSX logic that can't be
  // exercised through a static page render.
  const source = await readFile(new URL("../app/components/ReviewsView.tsx", import.meta.url), "utf8");
  const start = source.indexOf("function DraftReviewScoring");
  assert.notEqual(start, -1);
  const body = source.slice(start);
  assert.match(body, /reviewKind === "final_review"/, "the 'Curriculum completed' option must be gated to final reviews");
});
