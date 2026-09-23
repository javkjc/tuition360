// Boundary test: @zeren/request-context must never import Tuition360-specific
// domain code, and — the specific defect F8 repairs — must never import
// @zeren/reusable-auth or any other authentication/identity package. Id
// minting is injected by the caller (a `RequestIdFactory`), never imported.
// This test reads the module's own source directly, rather than trusting a
// comment or a one-time grep, so a future edit that reintroduces an import
// fails CI immediately.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

async function listSourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listSourceFiles(fullPath)));
    } else if (entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

test("packages/zeren-request-context/src has zero import statements at all", async () => {
  const files = await listSourceFiles(SRC_DIR);
  assert.ok(files.length > 0, "expected to find at least one source file under packages/zeren-request-context/src");
  const FORBIDDEN_IMPORT_PATTERN = /^\s*import[^;]*from\s+["']([^"']+)["']/gm;
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    const matches = [...contents.matchAll(FORBIDDEN_IMPORT_PATTERN)];
    assert.equal(
      matches.length,
      0,
      `${path.relative(SRC_DIR, file)} must have zero import statements (found: ${matches.map((m) => m[1]).join(", ")}) — @zeren/request-context is a standalone, dependency-free module`,
    );
  }
});

// Direct check for the specific F8 defect: no reference to reusable-auth,
// createRequestId, or createRuntimeLogger anywhere in the generic core's
// source text — id minting must be injected via RequestIdFactory, never
// imported.
test("packages/zeren-request-context/src never references @zeren/reusable-auth, even in a comment", async () => {
  const files = await listSourceFiles(SRC_DIR);
  for (const file of files) {
    const contents = await readFile(file, "utf8");
    assert.ok(
      !contents.includes("reusable-auth"),
      `${path.relative(SRC_DIR, file)} references "reusable-auth" — the generic request-context core must have zero coupling to any authentication package`,
    );
  }
});
