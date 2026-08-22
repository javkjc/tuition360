import { test } from "@playwright/test";
import { chromium } from "playwright";
import fs from "node:fs/promises";

const root = "http://127.0.0.1:4173/";
const evidenceDir = "/private/tmp/tuition360-review-final/.omo/evidence/edutrack-review-final";
const results = { reviewedSha: "8ebeb72830aa131536ef645b232f89456ca7ab19", actions: [], errors: [], scenarios: [], artifacts: [] };

function action(scenario, invocation, expected, observed, verdict, artifact = null) {
  results.actions.push({ scenario, invocation, expected, observed, verdict, artifact });
}

async function screenshot(page, name, fullPage = true) {
  const path = `${evidenceDir}/${name}.png`;
  await page.screenshot({ path, fullPage });
  results.artifacts.push({ id: name, kind: "browser-screenshot", path });
  return path;
}

async function overflow(page) {
  return page.evaluate(() => {
    const width = document.documentElement.scrollWidth;
    const viewport = window.innerWidth;
    const offenders = [...document.querySelectorAll("body *")].map((element) => {
      const rect = element.getBoundingClientRect();
      return { tag: element.tagName, text: (element.textContent || "").trim().slice(0, 80), right: Math.round(rect.right), width: Math.round(rect.width) };
    }).filter((item) => item.right > viewport + 1).slice(0, 10);
    return { width, viewport, horizontalOverflow: width > viewport + 1, offenders };
  });
}

async function openView(page, label) {
  await page.locator('button[aria-label="Open navigation"]').click();
  await page.locator(`#staff-navigation button[aria-label="${label}"]`).click();
}

async function gotoFresh(page, viewport) {
  await page.setViewportSize(viewport);
  await page.goto(root, { waitUntil: "networkidle" });
  await page.locator("h1").first().waitFor({ state: "visible", timeout: 10000 });
}

test("manual QA on fresh production server", async () => {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  const context = browser.contexts()[0];
  await context.clearCookies();
  const page = await context.newPage();
  page.on("console", (msg) => { if (["error", "warning"].includes(msg.type())) results.errors.push({ type: "console", level: msg.type(), text: msg.text(), url: page.url() }); });
  page.on("pageerror", (error) => results.errors.push({ type: "pageerror", text: String(error), url: page.url() }));
  page.on("requestfailed", (request) => results.errors.push({ type: "requestfailed", url: request.url(), failure: request.failure()?.errorText || "unknown" }));
  page.on("response", async (response) => { if (response.status() >= 400) results.errors.push({ type: "http", status: response.status(), url: response.url() }); });

  await gotoFresh(page, { width: 1440, height: 900 });
  const bootOverflow = await overflow(page);
  const bootText = await page.locator("body").innerText();
  const bootPass = /Dashboard/.test(bootText) && !bootOverflow.horizontalOverflow;
  const bootShot = await screenshot(page, "desktop-dashboard");
  action("boot-desktop", `page.goto(${root}) at 1440x900`, "Dashboard renders with no horizontal overflow", { heading: await page.locator("h1").first().innerText(), overflow: bootOverflow }, bootPass ? "PASS" : "FAIL", bootShot);

  const menu = page.locator('button[aria-label="Open navigation"]');
  const drawer = page.locator("#staff-navigation");
  const initiallyClosed = await menu.getAttribute("aria-expanded") === "false" && await drawer.getAttribute("aria-hidden") === "true";
  await menu.click();
  const openFocus = await page.evaluate(() => ({ active: document.activeElement?.getAttribute("aria-label"), inert: document.querySelector("main")?.hasAttribute("inert") }));
  const opened = await menu.getAttribute("aria-expanded") === "true" && await drawer.getAttribute("aria-hidden") === "false" && openFocus.inert && openFocus.active === "Close navigation";
  await page.keyboard.press("Escape");
  const escapeFocus = await page.evaluate(() => ({ expanded: document.querySelector('button[aria-label="Open navigation"]')?.getAttribute("aria-expanded"), active: document.activeElement?.getAttribute("aria-label"), inert: document.querySelector("main")?.hasAttribute("inert") }));
  const escaped = escapeFocus.expanded === "false" && escapeFocus.active === "Open navigation" && !escapeFocus.inert;
  await menu.click();
  await page.locator('button[aria-label="Close navigation"]').click();
  const closeFocus = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  const drawerShot = await screenshot(page, "desktop-drawer-closed");
  const drawerPass = initiallyClosed && opened && escaped && closeFocus === "Open navigation";
  action("drawer-keyboard-focus", "click Open navigation; press Escape; click Close navigation", "hidden drawer opens, traps focus, Escape/backdrop close, focus returns to menu", { initiallyClosed, openFocus, escaped, closeFocus }, drawerPass ? "PASS" : "FAIL", drawerShot);

  const cards = [
    ["Total students", "Students"],
    ["Screenings", "Communication Assessment"],
    ["Lessons completed", "Lessons"],
    ["Pending reviews", "Reviews"],
  ];
  const cardOutcomes = [];
  for (const [label, heading] of cards) {
    await page.goto(root, { waitUntil: "networkidle" });
    const card = page.locator(`button.metric-card-button[aria-label^="${label}:"]`);
    const present = await card.count() === 1;
    if (present) await card.click();
    const observed = await page.locator("h1").first().innerText();
    cardOutcomes.push({ label, expected: heading, observed, pass: present && observed === heading });
  }
  const cardShot = await screenshot(page, "dashboard-card-target");
  const cardsPass = cardOutcomes.every((item) => item.pass);
  action("dashboard-cards", "click each dashboard metric-card button", "each card opens its declared destination", cardOutcomes, cardsPass ? "PASS" : "FAIL", cardShot);

  await gotoFresh(page, { width: 1440, height: 900 });
  await openView(page, "Lessons");
  const allLessonMeta = await page.locator(".table-meta").first().innerText();
  await page.locator('select[aria-label="Filter lessons"]').selectOption({ label: "In progress" });
  const filteredMeta = await page.locator(".table-meta").first().innerText();
  const filteredRows = await page.locator(".lessons-table tbody tr").count();
  await page.locator('input[placeholder="Search student or lesson"]').fill("Lesson 1");
  const searchedRows = await page.locator(".lessons-table tbody tr").count();
  const lessonsPass = /Lessons/.test(await page.locator("h1").first().innerText()) && filteredRows > 0 && searchedRows > 0 && allLessonMeta !== filteredMeta;
  const lessonsShot = await screenshot(page, "lessons-filtered");
  action("lessons-list-filter", "open Lessons; select In progress; fill Search student or lesson=Lesson 1", "list, status filter, and search reduce visible records", { allLessonMeta, filteredMeta, filteredRows, searchedRows }, lessonsPass ? "PASS" : "FAIL", lessonsShot);

  await page.locator('input[placeholder="Search student or lesson"]').fill("");
  const currentRow = page.locator(".lessons-table tbody tr").filter({ hasText: "In progress" }).first();
  await currentRow.click();
  const lessonHeading = await page.locator("h1").first().innerText();
  const preComplete = await page.locator(".lesson-performance-grid").innerText();
  await page.locator('textarea[aria-label="What did you observe?"]').fill("Observed independent response and verbal recall.");
  await page.getByRole("button", { name: "Add conducted activity" }).click();
  await page.getByRole("button", { name: /Complete lesson/ }).first().click();
  const postComplete = await page.locator(".lesson-performance-grid").innerText();
  const lessonStatus = await page.locator(".lesson-meta-strip").innerText();
  const noFabricatedScore = /Not recorded/.test(preComplete) && /Not recorded/.test(postComplete) && !/7 \/ 10/.test(postComplete);
  const lessonPass = /^Lesson/.test(lessonHeading) && /Completed/.test(lessonStatus) && noFabricatedScore;
  const lessonShot = await screenshot(page, "lesson-completed-no-score");
  action("lesson-detail-completion", "click current Lessons row; fill observation; add activity; click Complete lesson", "lesson becomes Completed while unrecorded performance remains Not recorded", { lessonHeading, lessonStatus, preComplete, postComplete, noFabricatedScore }, lessonPass ? "PASS" : "FAIL", lessonShot);

  await page.goto(root, { waitUntil: "networkidle" });
  await openView(page, "Screening");
  const motor = page.getByLabel("Motor skills score out of 100");
  await motor.fill("77");
  await page.getByRole("button", { name: /Review calculated result/ }).click();
  await page.getByRole("button", { name: /Review recommendation/ }).click();
  await page.getByRole("button", { name: /Generate parent report/ }).click();
  await page.getByRole("button", { name: /Publish and share report/ }).click();
  await page.getByRole("button", { name: /Open parent preview/ }).click();
  const parentTextAfterScreening = await page.locator("body").innerText();
  const screeningPass = /Student M/.test(parentTextAfterScreening) && /Motor skills/.test(parentTextAfterScreening) && /77/.test(parentTextAfterScreening);
  const screeningShot = await screenshot(page, "screening-parent-motor-persisted");
  action("screening-category-persistence", "open Screening; set Motor skills=77; review; publish; open parent preview", "motor skills value persists into the published parent preview", { containsStudentM: /Student M/.test(parentTextAfterScreening), containsMotorSkills: /Motor skills/.test(parentTextAfterScreening), contains77: /77/.test(parentTextAfterScreening) }, screeningPass ? "PASS" : "FAIL", screeningShot);

  await page.goto(root, { waitUntil: "networkidle" });
  await openView(page, "Reviews");
  const reviewsTitle = await page.locator("h1").first().innerText();
  const jReviewRow = page.locator(".reviews-table tbody tr").filter({ hasText: "Student J" });
  await jReviewRow.click();
  const jHeading = await page.locator("h1").first().innerText();
  await page.getByRole("tab", { name: "Reviews" }).click();
  const jReviewPanel = await page.locator("body").innerText();
  await page.getByRole("tab", { name: "Reports" }).click();
  await page.getByRole("button", { name: "Open parent preview" }).click();
  const jParent = await page.locator("h1").first().innerText();
  const studentSpecificPass = reviewsTitle === "Reviews" && jHeading === "Student J" && /Reviews/.test(jReviewPanel) && jParent === "Student J";
  const studentSpecificShot = await screenshot(page, "student-j-parent-preview");
  action("student-specific-reviews-parent", "open Reviews; click Student J; inspect Reviews and Reports tabs; open parent preview", "selected student remains J across Reviews, Reports, and parent preview", { reviewsTitle, jHeading, jParent }, studentSpecificPass ? "PASS" : "FAIL", studentSpecificShot);

  await page.getByRole("button", { name: /Close preview/ }).click();
  await page.goto(root, { waitUntil: "networkidle" });
  await openView(page, "Reports");
  const reportsTitle = await page.locator("h1").first().innerText();
  const kRow = page.locator("table.data-table tbody tr").filter({ hasText: "Student K" }).first();
  const reportsRowPresent = await kRow.count() === 1;
  if (reportsRowPresent) await kRow.click();
  const kHeading = await page.locator("h1").first().innerText();
  await page.getByRole("tab", { name: "Reports" }).click();
  await page.getByRole("button", { name: "Open parent preview" }).click();
  const kParent = await page.locator("h1").first().innerText();
  const reportsPass = reportsTitle === "Reports" && reportsRowPresent && kHeading === "Student K" && kParent === "Student K";
  const reportsShot = await screenshot(page, "student-k-report-parent-preview");
  action("student-specific-reports-parent", "open Reports; click Student K report; open Student 360 Reports tab; open parent preview", "report selection and parent preview remain tied to Student K", { reportsTitle, reportsRowPresent, kHeading, kParent }, reportsPass ? "PASS" : "FAIL", reportsShot);

  await page.goto(root, { waitUntil: "networkidle" });
  await openView(page, "Settings");
  const timezoneSelect = page.locator('select[aria-label="Timezone"]');
  await timezoneSelect.selectOption("UTC");
  const utcStored = await page.evaluate(() => ({ stored: localStorage.getItem("edutrack-timezone"), value: document.querySelector('select[aria-label="Timezone"]')?.value }));
  await page.reload({ waitUntil: "networkidle" });
  const utcAfterReload = await page.locator('select[aria-label="Timezone"]').inputValue();
  await page.locator('select[aria-label="Timezone"]').selectOption("Asia/Singapore");
  const sgStored = await page.evaluate(() => ({ stored: localStorage.getItem("edutrack-timezone"), value: document.querySelector('select[aria-label="Timezone"]')?.value }));
  const timezonePass = utcStored.stored === "UTC" && utcStored.value === "UTC" && utcAfterReload === "UTC" && sgStored.stored === "Asia/Singapore" && sgStored.value === "Asia/Singapore";
  const timezoneShot = await screenshot(page, "timezone-singapore-persisted");
  action("timezone-setting-persistence", "open Settings; select UTC; reload; select Asia/Singapore", "timezone setting is stored and restored on reload", { utcStored, utcAfterReload, sgStored }, timezonePass ? "PASS" : "FAIL", timezoneShot);

  let midnight = { supported: Boolean(page.clock), passed: false };
  if (page.clock) {
    await page.clock.install({ time: new Date("2026-08-22T15:59:55.000Z") });
    await page.goto(root, { waitUntil: "networkidle" });
    const beforeMidnight = await page.getByRole("button", { name: /Open date and timezone settings/ }).innerText();
    await page.clock.runFor(10000);
    const afterMidnight = await page.getByRole("button", { name: /Open date and timezone settings/ }).innerText();
    midnight = { supported: true, beforeMidnight, afterMidnight, passed: beforeMidnight !== afterMidnight && /23 Aug/.test(afterMidnight) };
    const midnightShot = await screenshot(page, "timezone-midnight-boundary");
    action("timezone-midnight-boundary", "Playwright controlled clock at 2026-08-22T15:59:55Z; run 10s in Singapore", "dashboard date rolls from 22 Aug to 23 Aug at Singapore midnight", midnight, midnight.passed ? "PASS" : "FAIL", midnightShot);
  } else {
    action("timezone-midnight-boundary", "Playwright page.clock controlled-time scenario", "dashboard date rolls at Singapore midnight", midnight, "FAIL", null);
  }

  for (const [name, viewport] of [["tablet", { width: 768, height: 1024 }], ["phone", { width: 390, height: 844 }]]) {
    await gotoFresh(page, viewport);
    const over = await overflow(page);
    const shot = await screenshot(page, `${name}-dashboard`);
    const pass = !over.horizontalOverflow && /Dashboard/.test(await page.locator("h1").first().innerText());
    action(`responsive-${name}`, `page.goto(${root}) at ${viewport.width}x${viewport.height}`, "dashboard renders without horizontal overflow", { viewport, overflow: over }, pass ? "PASS" : "FAIL", shot);
  }

  results.summary = { pass: results.actions.filter((item) => item.verdict === "PASS").length, fail: results.actions.filter((item) => item.verdict === "FAIL").length, errors: results.errors.length, midnight };
  await fs.writeFile(`${evidenceDir}/manual-qa-runtime.json`, JSON.stringify(results, null, 2));
  await fs.writeFile(`${evidenceDir}/manual-qa-errors.json`, JSON.stringify(results.errors, null, 2));
  await page.close();
  await browser.close();
});
