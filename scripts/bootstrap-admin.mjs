import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const reusableBootstrap = resolve("node_modules/@zeren/reusable-auth/scripts/bootstrap-admin.mjs");
if (!existsSync(reusableBootstrap)) {
  console.error("The reusable auth package is unavailable; run npm install before bootstrap-admin.");
  process.exitCode = 1;
} else {
  const result = spawnSync(process.execPath, [reusableBootstrap, ...process.argv.slice(2)], { stdio: "inherit" });
  process.exitCode = result.status ?? 1;
}
