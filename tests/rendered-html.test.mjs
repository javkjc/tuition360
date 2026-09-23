import assert from "node:assert/strict";
import test from "node:test";

async function render(path = "/", requestHeaders = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(new URL(path, "http://localhost"), { headers: { accept: "text/html", ...requestHeaders } }),
    {
      ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

async function renderWorkspace(path) {
  return render(path);
}

test("the workspace root forwards to the dashboard route", async () => {
  const response = await render("/");
  assert.ok(
    [301, 302, 303, 307, 308].includes(response.status),
    `expected a redirect status, received ${response.status}`,
  );
});

test("dashboard renders derived workspace figures from seed records", async () => {
  const response = await renderWorkspace("/dashboard");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<title>Tuition360 · Student journey operations<\/title>/i);
  assert.match(html, /Welcome back, Demo Administrator/);
  assert.match(html, /Portfolio Demo — synthetic data/);
  assert.match(html, /Reset demo data/);
  assert.match(html, /Total students/);
  assert.match(html, /aria-label="Total students: 6\./);
  assert.match(html, /GMT[+]8 Singapore/);
  assert.match(html, /Ready to continue/);
  assert.match(html, /Student (<!-- -->)?J/);
  assert.match(html, /class="breadcrumb"[^>]*aria-label="Breadcrumb"/);
  assert.match(html, /class="breadcrumb"[\s\S]*?href="\/dashboard"[\s\S]*?Workspace/);
  assert.match(html, /aria-current="page">Dashboard/);
  assert.doesNotMatch(html, /Your site is taking shape|codex-preview|Building your site/i);
  assert.match(html, /href="\/students"/);
});

test("student list and student 360 render from relational records", async () => {
  const students = await renderWorkspace("/students");
  assert.equal(students.status, 200);
  const studentsHtml = await students.text();
  assert.match(studentsHtml, /Students and current curriculum progress/);
  assert.match(studentsHtml, /STU-0001/);

  const detail = await renderWorkspace("/students/STU-0001");
  assert.equal(detail.status, 200);
  const detailHtml = await detail.text();
  assert.match(detailHtml, /Student J/);
  assert.match(detailHtml, /Foundation Development Programme/);
  assert.match(detailHtml, /class="breadcrumb"[\s\S]*?href="\/dashboard"[\s\S]*?Workspace[\s\S]*?href="\/students"[\s\S]*?Students/);
  assert.match(detailHtml, /aria-current="page">Student (<!-- -->)?J/);
});

test("unknown identifiers produce explicit not-found states — never another record", async () => {
  const unknownStudent = await renderWorkspace("/students/STU-9999");
  assert.equal(unknownStudent.status, 200);
  const unknownHtml = await unknownStudent.text();
  assert.match(unknownHtml, /Student not found/);
  assert.doesNotMatch(unknownHtml, /Student M/);
  assert.doesNotMatch(unknownHtml, /Student J/);
});

test("deep-linked lesson sessions render for their owning enrolment", async () => {
  const lesson = await renderWorkspace("/students/STU-0001/enrolments/ENR-j-2/lessons/ENR-j-2-LES-07");
  assert.equal(lesson.status, 200);
  const lessonHtml = await lesson.text();
  assert.match(lessonHtml, /Lesson 7/);
  assert.match(lessonHtml, /Planned/);
});

test("a lesson requested under the wrong student is rejected, not substituted", async () => {
  const wrong = await renderWorkspace("/students/STU-0002/enrolments/ENR-j-2/lessons/ENR-j-2-LES-07");
  assert.equal(wrong.status, 200);
  const html = await wrong.text();
  assert.match(html, /Lesson not found/);
  assert.doesNotMatch(html, /Sentence Development/);
});

test("enrolment pages render curriculum history with lessons and reviews", async () => {
  const enrolment = await renderWorkspace("/students/STU-0001/enrolments/ENR-j-1");
  assert.equal(enrolment.status, 200);
  const html = await enrolment.text();
  assert.match(html, /Foundation Communication Programme/);
  assert.match(html, /completed/);
});

test("detail routes expose contextual breadcrumbs and deterministic parent links", async () => {
  const cases = [
    ["/students/STU-0001", "/students", "Back to students"],
    ["/students/STU-0001/screenings/SES-j-screening", "/students/STU-0001", "Back to student"],
    ["/students/STU-0001/enrolments/ENR-j-2", "/students/STU-0001", "Back to student"],
    ["/students/STU-0001/enrolments/ENR-j-2/lessons/ENR-j-2-LES-07", "/students/STU-0001/enrolments/ENR-j-2", "Back to curriculum"],
    ["/students/STU-0001/reviews/REV-j-e1-mid", "/students/STU-0001", "Back to student"],
    ["/reports/RPV-j-scr-v1", "/students/STU-0001", "Back to student"],
    ["/curriculum/CUR-fdp-b", "/curriculum", "Back to curriculum"],
  ];

  for (const [path, backHref, backLabel] of cases) {
    const response = await renderWorkspace(path);
    assert.equal(response.status, 200, `${path} failed`);
    const html = await response.text();
    assert.match(html, /aria-label="Breadcrumb"/i, `${path} has no breadcrumb`);
    assert.match(html, new RegExp(`href="${backHref.replaceAll("/", "\\/")}"`), `${path} has no parent link`);
    assert.match(html, new RegExp(backLabel), `${path} has no contextual back action`);
  }
});

test("report routes render frozen report versions and reject unknown ids", async () => {
  const report = await renderWorkspace("/reports/RPV-j-scr-v1");
  assert.equal(report.status, 200);
  const reportHtml = await report.text();
  assert.match(reportHtml, /Screening Evaluation/);
  assert.match(reportHtml, /Student J/);

  const missing = await renderWorkspace("/reports/RPV-nope");
  assert.equal(missing.status, 200);
  assert.match(await missing.text(), /Report not found/);
});

test("N6: staff report view presents human-friendly provenance, not raw curriculum/review IDs", async () => {
  const response = await renderWorkspace("/reports/RPV-j-comp-v1");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /What this report is a snapshot of/);
  assert.match(html, /Foundation Communication Programme/, "the curriculum's human name must appear");
  assert.match(html, /Final review/i);
  assert.doesNotMatch(html, /Review: REV-/, "a raw review id must not appear in the main presentation");
  assert.doesNotMatch(html, /Curriculum: CV-/, "a raw curriculum version id must not appear in the main presentation");
});

test("N6: a report with multiple versions for the same review shows version-history navigation; a single-version report does not", async () => {
  const multiVersion = await renderWorkspace("/reports/RPV-j-mid-v2");
  assert.equal(multiVersion.status, 200);
  const multiHtml = await multiVersion.text();
  assert.match(multiHtml, /Version history/);
  assert.match(multiHtml, /v1/);
  assert.match(multiHtml, /v2/);

  const singleVersion = await renderWorkspace("/reports/RPV-j-comp-v1");
  const singleHtml = await singleVersion.text();
  assert.doesNotMatch(singleHtml, /Version history/);
});

test("N6: a report share past its expiry displays as Expired in share history even though its stored status is still sent/viewed", async () => {
  const response = await renderWorkspace("/reports/RPV-k-comp-v1");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Expired/, "SHR-k-comp is stored as \"viewed\" but its expiresAt has already passed — must display as Expired");
});

test("N6: the parent report footer never shows internal/prototype language and reflects the configured centre name", async () => {
  const response = await render("/parent/report/share-token-j-mid");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.doesNotMatch(html, /prototype/i, "no internal/dev-facing language belongs in the guardian-facing footer");
  assert.match(html, /Portfolio Learning Studio/, "the footer must reflect the actual configured centre name, not a hardcoded string");
});

test("a parent who already recorded a decision (PD-j-mid: accepted) sees that it is final, not a re-editable choice", async () => {
  const response = await render("/parent/report/share-token-j-mid");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Recommendation accepted/);
  assert.match(html, /can(?:'|&#x27;)t be changed here/);
  assert.doesNotMatch(html, /Accept recommendation/, "no re-submit control once a decision is already recorded");
});

test("parent share tokens render the standalone parent report; bad tokens are denied", async () => {
  const shared = await render("/parent/report/share-token-m-scr");
  assert.equal(shared.status, 200);
  const sharedHtml = await shared.text();
  assert.match(sharedHtml, /parent-shell|parent-report/);
  assert.match(sharedHtml, /Screening Evaluation/);
  assert.match(sharedHtml, /Portfolio Demo — synthetic data/);
  assert.match(sharedHtml, /Accept recommendation|Request discussion/);

  const denied = await render("/parent/report/not-a-real-token");
  assert.equal(denied.status, 200);
  const deniedHtml = await denied.text();
  assert.doesNotMatch(deniedHtml, /Accept recommendation/);
  assert.doesNotMatch(deniedHtml, /\/ 100<\/small>/);
});

test("curriculum library deep links resolve published definitions", async () => {
  const library = await renderWorkspace("/curriculum");
  assert.equal(library.status, 200);
  const definition = await renderWorkspace("/curriculum/CUR-fdp-b");
  assert.equal(definition.status, 200);
  const html = await definition.text();
  assert.match(html, /Foundation Development Programme/);
  assert.match(html, /FDP-B/);
});

test("index routes for screenings, lessons, reviews, reports, content and administration render", async () => {
  for (const path of ["/screenings", "/lessons", "/reviews", "/reports", "/content"]) {
    const response = await renderWorkspace(path);
    assert.equal(response.status, 200, `${path} failed`);
    const html = await response.text();
    assert.doesNotMatch(html, /Your site is taking shape/i, `${path} rendered starter copy`);
  }

  const administration = await render("/administration");
  assert.equal(administration.status, 200, "/administration failed");
  assert.doesNotMatch(await administration.text(), /Your site is taking shape/i);
});

test("take-home notes empty state and lesson, Student360, and enrolment integrations render", async () => {
  const lesson = await renderWorkspace("/students/STU-0001/enrolments/ENR-j-2/lessons/ENR-j-2-LES-07");
  const lessonHtml = await lesson.text();
  assert.match(lessonHtml, /Take-home notes/);
  assert.match(lessonHtml, /No take-home notes recorded/);

  const student = await renderWorkspace("/students/STU-0001");
  assert.match(await student.text(), /Take-home notes/);

  const enrolment = await renderWorkspace("/students/STU-0001/enrolments/ENR-j-2");
  assert.match(await enrolment.text(), /Take-home history/);
});

test("Work Queue shows how long an item has been waiting, not just what it is", async () => {
  // STU-0001's mid-review (REV-j-e2-mid) has been due since 2026-08-01 in
  // the seed fixture. The reference date was computed by buildWorkQueue but
  // never rendered anywhere — a returning user had no way to tell a
  // fresh item from one that's been sitting for weeks.
  const response = await renderWorkspace("/work");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Since 2026-08-01/);
});

test("screening list and completed workspace render the T2 recommendation surface", async () => {
  const list = await renderWorkspace("/screenings");
  assert.equal(list.status, 200);
  const listHtml = await list.text();
  assert.match(listHtml, /Screening records/);
  assert.match(listHtml, /Search student or ID/);
  assert.match(listHtml, /Mira Sol/);
  assert.match(listHtml, /SES-m-screening/);

  const completed = await renderWorkspace("/students/STU-0002/screenings/SES-m-screening");
  assert.equal(completed.status, 200);
  const completedHtml = await completed.text();
  assert.match(completedHtml, /Curriculum recommendation/);
  assert.match(completedHtml, /Foundation Development Programme/);
  assert.match(completedHtml, /Curriculum version 2/);
  assert.match(completedHtml, /Record parent acceptance/);
});

test("completed screening surfaces an explicit share action, and the wizard button never overpromises that publishing already shares", async () => {
  // STU-0001's screening report (RPV-j-scr-v1) has only a revoked share
  // (SHR-j-scr) — i.e. no active share — so the published-record panel
  // must offer a direct "Share with guardian" action, not just "View
  // report" (which used to be the only way to discover that sharing is a
  // separate, still-pending step after publishing).
  const response = await renderWorkspace("/students/STU-0001/screenings/SES-j-screening");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Report published/);
  assert.match(html, /Share with guardian/);
  assert.doesNotMatch(html, /Open parent preview/);
  assert.doesNotMatch(html, /Publish and share report/);
});

test("administration renders without external identity headers", async () => {
  const response = await render("/administration");
  assert.equal(response.status, 200);
  assert.doesNotMatch(await response.text(), /Your site is taking shape/i);
});

test("workspace routes remain anonymous-compatible", async () => {
  const response = await render("/dashboard");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Welcome back, Demo Administrator/);
});
