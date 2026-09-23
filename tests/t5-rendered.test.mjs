import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render(path) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(new URL(path, "http://localhost"), { headers: { accept: "text/html" } }),
    {
      ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("Student360 renders the shared progress projection with current and historical context", async () => {
  const response = await render("/students/STU-0001");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Progress/);
  assert.match(html, /6 \/ 12/);
  assert.match(html, /Screening baseline/);
  assert.match(html, /Take-home support/);
  assert.match(html, /Pending enrolments/);
  assert.match(html, /Awaiting parent decision/);
  assert.match(html, /Historical enrolments/);
  assert.match(html, /Curriculum Review/);
  assert.match(html, /Version[\s\S]*?2/);
});

test("Student360 renders zero-state progress without misleading percentages", async () => {
  const response = await render("/students/STU-0003");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /No screening baseline/);
  assert.match(html, /Not started/);
  assert.doesNotMatch(html, /NaN/);
});

test("Student360 Overview reads the same shared lesson projection as Progress", async () => {
  const response = await render("/students/STU-0001");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /6 \/ 12/);
  const source = await readFile(new URL("../app/components/Student360View.tsx", import.meta.url), "utf8");
  const overviewStart = source.indexOf("function OverviewTab");
  const overviewEnd = source.indexOf("function OriginalScreeningPanel");
  const overview = source.slice(overviewStart, overviewEnd);
  assert.match(overview, /detail\.lessonsProgress\.completed/);
  assert.match(overview, /detail\.lessonsProgress\.total/);
  assert.match(overview, /detail\.lessonsProgress\.percent/);
  assert.doesNotMatch(overview, /detail\.lessons\.filter|detail\.lessons\.length|detail\.progressPercent/);
});

test("Student360 does not offer a parent-preview link for a guardian whose only share has already expired", async () => {
  // STU-0004's only share (SHR-k-comp) is stored as "viewed" with an
  // expiresAt in the past — lazily expired, never written back to the
  // stored status column. The header must not read this as a still-live
  // share (it previously matched any status other than "revoked").
  const response = await render("/students/STU-0004");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.doesNotMatch(html, /Open parent preview/);
});

test("EnrolmentDetail renders pinned progress and makes completed history read-only", async () => {
  const current = await render("/students/STU-0001/enrolments/ENR-j-2");
  assert.equal(current.status, 200);
  const currentHtml = await current.text();
  assert.match(currentHtml, /6 of 12 lessons completed — 50%/);
  assert.match(currentHtml, /Operational details/);

  const historical = await render("/students/STU-0001/enrolments/ENR-j-1");
  assert.equal(historical.status, 200);
  const historicalHtml = await historical.text();
  assert.match(historicalHtml, /Historical outcome preserved/);
  assert.match(historicalHtml, /Foundation Communication Programme/);
  assert.doesNotMatch(historicalHtml, /Manage enrolment/);

  const ready = await render("/students/STU-0005");
  assert.equal(ready.status, 200);
  const readyHtml = await ready.text();
  assert.match(readyHtml, /12 of 12 lessons completed — 100%/);
  assert.match(readyHtml, /Ready for Curriculum Review/);
  assert.match(readyHtml, /remains in progress/);
});
