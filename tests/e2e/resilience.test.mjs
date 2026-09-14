// H3 hardening: zoom/narrow-viewport layout resilience, long/pathological
// content, and empty-state checks against the real local dev server and its
// real in-browser demo data store (see the H3 report for why demo mode has
// no server API to intercept: it is a pure client-side snapshot in
// localStorage, seeded by app/data/seed.ts and persisted by
// app/data/storage.ts's LocalSnapshotStorageAdapter under the
// `tuition360-demo-database-v1` key -- these tests read/write that key
// directly to set up long-content and empty-state fixtures).
//
// Run with the dev server already up:
//   npm run dev:demo &
//   node --test tests/e2e/resilience.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE_URL, isServerReachable, loadPlaywright } from "./playwright-env.mjs";

const PAGES = ["/dashboard", "/students", "/screenings", "/curriculum", "/lessons", "/reviews", "/reports", "/content", "/administration"];

// Playwright cannot drive real browser zoom; we approximate it the way the
// H3 task instructions suggest, but via the metric that actually matches
// real browser zoom semantics: real ctrl/cmd+zoom shrinks window.innerWidth
// (so responsive media queries fire), unlike the CSS `zoom` property applied
// to an element, which scales rendering without changing layout viewport
// width and produces false-positive overflow. So 125/150/200% zoom on a
// 1280px baseline is approximated as real 1024/853/640px viewports.
const ZOOM_EQUIVALENT_WIDTHS = { "125%": 1024, "150%": 853, "200%": 640 };
const NARROW_VIEWPORTS = [
  { width: 390, height: 650 },
  { width: 768, height: 600 },
  { width: 1366, height: 600 },
];

async function withBrowser(run) {
  const playwright = await loadPlaywright();
  if (!playwright) {
    console.warn("[resilience] Playwright is not installed locally -- skipping.");
    return;
  }
  if (!(await isServerReachable())) {
    console.warn(`[resilience] Dev server not reachable at ${BASE_URL} (run \`npm run dev:demo\` first) -- skipping.`);
    return;
  }
  const browser = await playwright.chromium.launch();
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
}

async function assertNoPageHorizontalScroll(page, path) {
  await page.goto(BASE_URL + path, { waitUntil: "networkidle" });
  await page.waitForTimeout(250);
  const measure = () => ({
    docScrollWidth: document.documentElement.scrollWidth,
    windowInner: window.innerWidth,
  });
  let info;
  try {
    info = await page.evaluate(measure);
  } catch {
    // A late client-side navigation/hydration can tear down the execution
    // context mid-read; settle once more and retry a single time.
    await page.waitForLoadState("networkidle");
    info = await page.evaluate(measure);
  }
  assert.ok(
    info.docScrollWidth <= info.windowInner + 2,
    `${path} has page-level horizontal scroll (scrollWidth ${info.docScrollWidth} > innerWidth ${info.windowInner})`,
  );
}

test("no page-level horizontal scroll at 125/150/200% zoom-equivalent widths", async () => {
  await withBrowser(async (browser) => {
    for (const width of Object.values(ZOOM_EQUIVALENT_WIDTHS)) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      for (const path of PAGES) {
        await assertNoPageHorizontalScroll(page, path);
      }
      await page.close();
    }
  });
});

test("no page-level horizontal scroll at narrow/short viewports (390x650, 768x600, 1366x600)", async () => {
  await withBrowser(async (browser) => {
    for (const viewport of NARROW_VIEWPORTS) {
      const page = await browser.newPage({ viewport });
      for (const path of PAGES) {
        await assertNoPageHorizontalScroll(page, path);
      }
      await page.close();
    }
  });
});

test("long student/curriculum names and long notes wrap without page-level horizontal scroll", async () => {
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(BASE_URL + "/dashboard", { waitUntil: "networkidle" });
    const storageKey = await page.evaluate(() => Object.keys(localStorage).find((key) => key.startsWith("tuition360-demo-database")));
    assert.ok(storageKey, "expected a tuition360-demo-database-v* localStorage key after first load");

    const database = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storageKey);
    const longName = "Alexandria-Priyamvada Nnamdi-Featherstonehaugh-Worthington the Third, Esquire of Upper Wobbleton-on-Sea";
    const longTitle = "The Comprehensive Foundation-to-Advanced Integrated Cross-Disciplinary Communication and Numeracy Development Curriculum Framework for Multi-Stage Learners (Extended Pilot Edition, Revision 7)";
    const longNote = "Stress-testing wrapping behaviour across the UI with a very long free-text note field. ".repeat(20);

    database.students[0].name = longName;
    database.students[0].notes = longNote;
    database.curriculumDefinitions[0].name = longTitle;

    await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), { key: storageKey, value: database });

    for (const path of ["/dashboard", "/students", `/students/${database.students[0].id}`, "/curriculum", `/curriculum/${database.curriculumDefinitions[0].id}`]) {
      await assertNoPageHorizontalScroll(page, path);
    }
  });
});

test("empty database renders useful empty states with no broken table shells or dead primary actions", async () => {
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(BASE_URL + "/dashboard", { waitUntil: "networkidle" });
    const storageKey = await page.evaluate(() => Object.keys(localStorage).find((key) => key.startsWith("tuition360-demo-database")));
    const emptyDatabase = {
      schools: [], staffUsers: [], students: [], guardians: [], studentGuardians: [],
      assessmentDefinitions: [], assessmentVersions: [], rubricDefinitions: [], rubricVersions: [],
      curriculumDefinitions: [], curriculumVersions: [], lessonTemplates: [], enrolments: [],
      lessonSessions: [], takeHomeNotes: [], assessmentSessions: [], reviews: [], reportVersions: [],
      reportShares: [], parentDecisions: [], activityRecords: [],
    };
    await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), { key: storageKey, value: emptyDatabase });

    await page.goto(BASE_URL + "/students", { waitUntil: "networkidle" });
    await assert.doesNotReject(page.getByText("No students yet.").waitFor({ timeout: 2000 }));
    const addStudentButton = page.getByRole("button", { name: "Add student" });
    assert.equal(await addStudentButton.isDisabled(), false, "Add student primary action should stay enabled from an empty state");

    await page.goto(BASE_URL + "/dashboard", { waitUntil: "networkidle" });
    await assert.doesNotReject(page.getByText("No recorded activity yet.").waitFor({ timeout: 2000 }));
  });
});
