import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";

const root = new URL("..", import.meta.url).pathname;
const artifact = join(root, "packages", "zeren-reusable-auth.tgz");

function packageContents() {
  return execFileSync("tar", ["-tzf", artifact], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
}

function filesUnder(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...filesUnder(path));
    } else {
      files.push(path);
    }
  }
  return files;
}

test("the checked-in reusable-auth artifact is complete and shareable", () => {
  assert.equal(statSync(artifact).isFile(), true);
  const contents = packageContents();
  const packageJson = JSON.parse(execFileSync("tar", ["-xOf", artifact, "package/package.json"], { encoding: "utf8" }));

  assert.equal(packageJson.name, "@zeren/reusable-auth");
  assert.equal(packageJson.version, "0.1.0");
  assert.equal(packageJson.private, true);
  for (const subpath of ["./auth", "./integration", "./logging", "./admin", "./access", "./security/headers", "./security/request-security", "./migrations/*"]) {
    assert.ok(packageJson.exports[subpath], `missing package export: ${subpath}`);
  }
  assert.equal(packageJson.exports["./auth"].import, "./dist/package/worker/auth/index.js");
  assert.equal(packageJson.exports["./auth"].types, "./dist/package/worker/auth/index.d.ts");
  for (const target of [
    "package/dist/package/worker/auth/index.js",
    "package/dist/package/worker/auth/index.d.ts",
    "package/dist/package/worker/integration/index.js",
    "package/dist/package/worker/logging/index.js",
    "package/dist/package/worker/admin/api.js",
    "package/dist/package/worker/access/provisioner.js",
    "package/dist/package/worker/security/headers.js",
    "package/dist/package/worker/security/request-security.js",
    "package/migrations/0001_authz_foundation.sql",
    "package/scripts/bootstrap-admin.mjs",
  ]) {
    assert.ok(contents.includes(target), `missing package entry: ${target}`);
  }

  assert.equal(contents.some((entry) => /(^|\/)(tests?|evidence|\.git)(\/|$)/i.test(entry)), false);
  assert.equal(contents.some((entry) => /(^|\/)(\.env|wrangler\.jsonc|\.dev\.vars)/i.test(entry)), false);
  assert.equal(contents.some((entry) => /tuition360|edutrack|centre_admin/i.test(entry)), false);

  const extraction = mkdtempSync(join(tmpdir(), "reusable-auth-package-"));
  try {
    execFileSync("tar", ["-xzf", artifact, "-C", extraction]);
    const extractedFiles = filesUnder(join(extraction, "package"));
    for (const file of extractedFiles) {
      const text = readFileSync(file, "utf8");
      assert.equal(/tuition360|edutrack|centre_admin/i.test(text), false, relative(extraction, file));
      assert.equal(/\/Users\/[^\n]*\/projects\/|\.\.\/zeren-products|file:\.\.\//i.test(text), false, relative(extraction, file));
    }
  } finally {
    rmSync(extraction, { recursive: true, force: true });
  }
});

test("Tuition360 resolves reusable-auth from the repository artifact", () => {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const lockfile = readFileSync(join(root, "package-lock.json"), "utf8");
  assert.equal(manifest.dependencies["@zeren/reusable-auth"], "file:packages/zeren-reusable-auth.tgz");
  assert.equal(lockfile.includes("zeren-products"), false);
  assert.equal(statSync(join(root, "node_modules", "@zeren", "reusable-auth")).isDirectory(), true);
});
