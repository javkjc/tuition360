import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the EduTrack teacher workspace", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>EduTrack · Student journey operations<\/title>/i);
  assert.match(html, /Good morning, Ms\. Tan/);
  assert.match(html, /Today’s lessons/);
  assert.match(html, /Student J/);
  assert.match(html, /Student M/);
  assert.match(html, /Student K/);
  assert.match(html, /Parent preview/);
  assert.doesNotMatch(html, /Your site is taking shape|codex-preview|Building your site/i);
});

test("keeps starter-only preview metadata out of the finished surface", async () => {
  const [page, layout, packageJson] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(page, /SkeletonPreview|codex-preview|_sites-preview/);
  assert.doesNotMatch(layout, /codex-preview|_sites-preview|Starter Project/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
});

test("keeps lesson records isolated and saves the conducted session contract", async () => {
  const [page, lesson, demoData] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/LessonView.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/lib/demoData.ts", import.meta.url), "utf8"),
  ]);

  assert.match(page, /LessonView key=\{`\$\{selectedStudent\.id\}-\$\{lesson\.number\}`\}/);
  assert.match(page, /conducted: string\[\], takeHomeIssued: boolean/);
  assert.match(lesson, /onComplete\(student\.id, lesson\.number, observation, conducted, takeHome\)/);
  assert.match(demoData, /takeHomeIssued: boolean/);
});

test("renders actionable dashboard summaries with Singapore timezone", async () => {
  const response = await render();
  const html = await response.text();

  assert.match(html, /class="metric-card metric-card-button"/);
  assert.match(html, /aria-label="Total students: Open students"/);
  assert.match(html, /aria-label="Screenings: Open screenings"/);
  assert.match(html, /aria-label="Lessons completed: Open lessons"/);
  assert.match(html, /aria-label="Pending reviews: Open reviews"/);
  assert.match(html, /GMT[+]8 Singapore/);
});

test("uses each student's recorded screening score as the progress baseline", async () => {
  const [reviews, lesson, demoData, reports, screening, parent] = await Promise.all([
    readFile(new URL("../app/components/ReviewsView.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/LessonView.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/lib/demoData.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/ReportsView.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/ScreeningView.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/ParentReportView.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(reviews, /return \[student\.screeningScore, student\.midReviewScore, student\.finalReviewScore\]/);
  assert.doesNotMatch(reviews, /return \[42, 58, 76\]/);
  assert.match(reviews, /function getReviewContext\(student: StudentRecord\)/);
  assert.doesNotMatch(reviews, /selectedStudent\.initial === "M" \? "Due 21 Aug"/);
  assert.match(lesson, /useState\(lesson\.conducted\)/);
  assert.match(lesson, /const result = lesson\.result/);
  assert.match(demoData, /takeHomeIssued: status === "completed"/);
  assert.match(reports, /getReportSnapshot\(selectedReport\)/);
  assert.match(screening, /screeningCategories\?\.communication/);
  assert.match(screening, /onComplete\(selectedStudent\.id, overall, \{ communication: scores\[0\].*motorSkills: scores\[3\]/);
  assert.match(parent, /student\.screeningCategories/);
  assert.doesNotMatch(parent, /tierLabel = student\.tier \? `\$\{student\.tier\} · Foundation`/);
  assert.match(demoData, /motorSkills: number/);
  assert.match(reports, /onOpenSelectedParent/);
  assert.match(reviews, /getScoreDeltas\(student\.screeningCategories, student\.latestReviewCategories\)/);
  assert.doesNotMatch(demoData, /latestReviewDeltas/);
  assert.doesNotMatch(lesson, /result: "7 \/ 10"/);
  assert.match(await readFile(new URL("../app/lib/timezone.ts", import.meta.url), "utf8"), /getMillisecondsToTimezoneMidnight/);
});
