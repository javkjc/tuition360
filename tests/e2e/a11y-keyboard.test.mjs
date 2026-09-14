// H3 hardening: keyboard-only navigation + accessible-semantics browser
// checks against the real local dev server (npm run dev:demo), driven with
// Playwright's Chromium (the only browser engine available in this
// sandbox -- see BROWSER MATRIX note in the H3 report). Firefox/WebKit are
// not installed locally; this suite skips itself rather than failing when
// no browser or no reachable dev server is available.
//
// Run with the dev server already up:
//   npm run dev:demo &
//   node --test tests/e2e/a11y-keyboard.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditDomIssues, BASE_URL, isServerReachable, loadPlaywright } from "./playwright-env.mjs";

const LIST_PAGES = ["/", "/dashboard", "/students", "/screenings", "/curriculum", "/lessons", "/reviews", "/reports", "/content", "/administration"];

async function withBrowser(run) {
  const playwright = await loadPlaywright();
  if (!playwright) {
    console.warn("[a11y-keyboard] Playwright is not installed locally (no `playwright` package, no global fallback) -- skipping.");
    return;
  }
  if (!(await isServerReachable())) {
    console.warn(`[a11y-keyboard] Dev server not reachable at ${BASE_URL} (run \`npm run dev:demo\` first) -- skipping.`);
    return;
  }
  const browser = await playwright.chromium.launch();
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
}

test("list pages have no unlabeled buttons, duplicate ids, unlabeled roving tabindex rows, or heading skips", async () => {
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    for (const path of LIST_PAGES) {
      await page.goto(BASE_URL + path, { waitUntil: "networkidle" });
      const issues = await page.evaluate(auditDomIssues);
      assert.deepEqual(issues, [], `${path} has accessibility issues: ${issues.join("; ")}`);
    }
  });
});

test("form inputs show a visible focus-visible outline (regression: globals.css outline:0 reset)", async () => {
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(BASE_URL + "/students", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Add student" }).click();

    const nameInput = page.locator("label.field:has-text('Full name') input");
    await nameInput.focus();
    const nameFocusStyle = await nameInput.evaluate((el) => getComputedStyle(el).outlineStyle);
    assert.notEqual(nameFocusStyle, "none", "Full name input has no visible focus-visible outline");

    const searchInput = page.locator(".search-field input").first();
    await page.goto(BASE_URL + "/students", { waitUntil: "networkidle" });
    await searchInput.focus();
    const searchFocusStyle = await searchInput.evaluate((el) => getComputedStyle(el).outlineStyle);
    assert.notEqual(searchFocusStyle, "none", "Student search input has no visible focus-visible outline");
  });
});

test("clickable table rows are keyboard-reachable, self-describing, and Enter/Space activate them", async () => {
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(BASE_URL + "/students", { waitUntil: "networkidle" });
    const row = page.locator("tr.clickable-row").first();
    const role = await row.getAttribute("role");
    const label = await row.getAttribute("aria-label");
    assert.equal(role, "button", "clickable-row is missing role=\"button\"");
    assert.ok(label && label.length > 0, "clickable-row is missing an aria-label");

    await row.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/students\//);
    assert.match(page.url(), /\/students\/STU-/);
  });
});

test("staff navigation drawer traps focus, closes on Escape, and restores focus to the toggle", async () => {
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    await page.goto(BASE_URL + "/dashboard", { waitUntil: "networkidle" });
    const toggle = page.getByRole("button", { name: /navigation/i }).first();
    await toggle.focus();
    await toggle.press("Enter");
    await page.waitForTimeout(150);
    const isOpen = await page.evaluate(() => document.getElementById("staff-navigation")?.classList.contains("is-open"));
    assert.equal(isOpen, true, "drawer did not open on Enter");

    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    const isClosed = await page.evaluate(() => !document.getElementById("staff-navigation")?.classList.contains("is-open"));
    assert.equal(isClosed, true, "drawer did not close on Escape");

    const restoredLabel = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    assert.match(restoredLabel ?? "", /navigation/i, "focus was not restored to the drawer toggle after Escape");
  });
});

test("double-clicking a submit button does not create a duplicate record, and empty-form validation is announced", async () => {
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(BASE_URL + "/students", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Add student" }).click();
    await page.locator("label.field:has-text('Full name') input").fill("E2E Dup Guard Student");
    await page.locator("label.field:has-text('Date of birth') input").fill("2015-01-01");
    const submit = page.getByRole("button", { name: "Create student" });
    await Promise.all([submit.click(), submit.click()]);
    await page.waitForTimeout(400);
    await page.goto(BASE_URL + "/students", { waitUntil: "networkidle" });
    const count = await page.locator("tr.clickable-row:has-text('E2E Dup Guard Student')").count();
    assert.equal(count, 1, `expected exactly one row for the double-submitted student, found ${count}`);

    await page.getByRole("button", { name: "Add student" }).click();
    await page.getByRole("button", { name: "Create student" }).click();
    const errors = await page.locator(".field-error").allTextContents();
    assert.ok(errors.length > 0, "submitting an empty required form produced no visible field errors");
    const nameInvalid = await page.locator("label.field:has-text('Full name') input").getAttribute("aria-invalid");
    assert.equal(nameInvalid, "true", "invalid Full name input is missing aria-invalid");
  });
});
