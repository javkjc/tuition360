// Shared Playwright bootstrap for the H3 accessibility / resilience browser
// suite. `playwright` is intentionally NOT a project devDependency (adding
// one is H1's call, not H3's) -- this resolves it from wherever it is
// already installed: a real project dependency if one shows up later, or
// the global install this sandbox ships at PLAYWRIGHT_BROWSERS_PATH's
// sibling location. If neither is present the tests skip themselves with a
// clear message instead of failing the whole suite.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const CANDIDATE_SPECIFIERS = ["playwright", "/opt/node22/lib/node_modules/playwright/index.mjs"];

export async function loadPlaywright() {
  for (const specifier of CANDIDATE_SPECIFIERS) {
    try {
      if (specifier.startsWith("/")) return await import(specifier);
      require.resolve(specifier);
      return await import(specifier);
    } catch {
      // try next candidate
    }
  }
  return null;
}

export const BASE_URL = process.env.TUITION360_E2E_BASE_URL ?? "http://localhost:3000";

export async function isServerReachable(baseUrl = BASE_URL) {
  try {
    const response = await fetch(baseUrl, { method: "GET" });
    return response.status < 500;
  } catch {
    return false;
  }
}

/** Collects the same accessibility-relevant DOM issues used throughout H3's manual audit. */
export function auditDomIssues() {
  const out = [];
  const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
  const seen = {};
  for (const id of ids) seen[id] = (seen[id] || 0) + 1;
  for (const [id, count] of Object.entries(seen)) if (count > 1) out.push(`DUP_ID:${id} x${count}`);

  document.querySelectorAll("button").forEach((btn) => {
    const text = btn.textContent?.trim();
    if (!text && !btn.getAttribute("aria-label") && !btn.getAttribute("aria-labelledby")) {
      out.push(`BUTTON_NO_NAME: ${btn.outerHTML.slice(0, 150)}`);
    }
  });

  document.querySelectorAll("input, select, textarea").forEach((input) => {
    if (input.type === "hidden") return;
    const id = input.id;
    const hasLabel = id && document.querySelector(`label[for="${CSS.escape(id)}"]`);
    const wrapped = input.closest("label");
    if (!hasLabel && !input.getAttribute("aria-label") && !input.getAttribute("aria-labelledby") && !wrapped) {
      out.push(`INPUT_NO_LABEL: ${input.outerHTML.slice(0, 150)}`);
    }
  });

  document.querySelectorAll("[tabindex]").forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (!["button", "a", "input", "select", "textarea"].includes(tag) && !el.getAttribute("role")) {
      out.push(`TABBABLE_NO_ROLE: <${tag}> ${el.outerHTML.slice(0, 100)}`);
    }
  });

  document.querySelectorAll("img").forEach((img) => {
    if (!img.hasAttribute("alt")) out.push(`IMG_NO_ALT: ${img.outerHTML.slice(0, 100)}`);
  });

  const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => Number(h.tagName[1]));
  let previous = 0;
  const headingIssues = [];
  for (const level of headings) {
    if (previous !== 0 && level > previous + 1) headingIssues.push(`${previous}->${level}`);
    previous = level;
  }
  if (headingIssues.length) out.push(`HEADING_SKIP: ${headingIssues.join(",")} seq:${headings.join(",")}`);

  if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 2) out.push("HORIZONTAL_SCROLL");

  return out;
}
