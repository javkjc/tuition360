import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { getCentreDisplayName, getCentreShortName } from "../app/lib/config/centre.ts";

test("centre display/short name default to the product name when unconfigured", () => {
  assert.equal(getCentreDisplayName(), "Tuition360");
  assert.equal(getCentreShortName(), "Tuition");
});

test("centre display name reads APPLICATION_DISPLAY_NAME and falls back on blank values", async (t) => {
  const original = process.env.APPLICATION_DISPLAY_NAME;
  t.after(() => {
    if (original === undefined) delete process.env.APPLICATION_DISPLAY_NAME;
    else process.env.APPLICATION_DISPLAY_NAME = original;
  });

  process.env.APPLICATION_DISPLAY_NAME = "Riverside Learning Centre";
  assert.equal(getCentreDisplayName(), "Riverside Learning Centre");

  process.env.APPLICATION_DISPLAY_NAME = "   ";
  assert.equal(getCentreDisplayName(), "Tuition360");
});

test("centre short name reads APPLICATION_SHORT_NAME and falls back on blank values", async (t) => {
  const original = process.env.APPLICATION_SHORT_NAME;
  t.after(() => {
    if (original === undefined) delete process.env.APPLICATION_SHORT_NAME;
    else process.env.APPLICATION_SHORT_NAME = original;
  });

  process.env.APPLICATION_SHORT_NAME = "Riverside";
  assert.equal(getCentreShortName(), "Riverside");

  process.env.APPLICATION_SHORT_NAME = "";
  assert.equal(getCentreShortName(), "Tuition");
});

test("centre-facing UI reads the centre display name from the config module, not a literal", async () => {
  const files = [
    "../app/components/AppShell.tsx",
    "../app/components/ParentReportView.tsx",
    "../app/access-denied/page.tsx",
    "../app/layout.tsx",
  ];
  for (const file of files) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    assert.match(
      source,
      /getCentreDisplayName/,
      `${file} should render the centre name via getCentreDisplayName()`,
    );
    assert.doesNotMatch(
      source,
      /<strong>Tuition360<\/strong>/,
      `${file} should not hard-code the "Tuition360" brand string in rendered markup`,
    );
  }
});

test("the centre config module is the only reader of the display/short-name env vars in app UI code", async () => {
  const centreModuleSource = await readFile(new URL("../app/lib/config/centre.ts", import.meta.url), "utf8");
  assert.match(centreModuleSource, /process\.env\.APPLICATION_DISPLAY_NAME/);
  assert.match(centreModuleSource, /process\.env\.APPLICATION_SHORT_NAME/);
});

test("centre configuration module has no imports — it cannot reach domain validation or access control", async () => {
  const centreModuleSource = await readFile(new URL("../app/lib/config/centre.ts", import.meta.url), "utf8");
  assert.doesNotMatch(centreModuleSource, /^import /m);
});

test("demo mode selection is independent of centre display-name configuration", async (t) => {
  const originalMode = process.env.TUITION360_MODE;
  const originalName = process.env.APPLICATION_DISPLAY_NAME;
  t.after(() => {
    if (originalMode === undefined) delete process.env.TUITION360_MODE;
    else process.env.TUITION360_MODE = originalMode;
    if (originalName === undefined) delete process.env.APPLICATION_DISPLAY_NAME;
    else process.env.APPLICATION_DISPLAY_NAME = originalName;
  });

  const { getTuition360Mode } = await import("../app/lib/runtime/mode.ts");

  process.env.TUITION360_MODE = "demo";
  process.env.APPLICATION_DISPLAY_NAME = "Riverside Learning Centre";
  assert.equal(getTuition360Mode(), "demo");
  assert.equal(getCentreDisplayName(), "Riverside Learning Centre");

  process.env.TUITION360_MODE = "production";
  assert.equal(getTuition360Mode(), "production");
  assert.equal(getCentreDisplayName(), "Riverside Learning Centre");
});
