import { cp, readdir } from "node:fs/promises";
import { resolve } from "node:path";

const sourceDirectory = resolve("node_modules/@zeren/reusable-auth/migrations");
const targetDirectory = resolve("migrations");
const sourceFiles = (await readdir(sourceDirectory)).filter((file) => /^\d{4}_.+\.sql$/.test(file)).sort();
if (sourceFiles.length === 0) {
  console.error("The reusable auth package does not expose migrations.");
  process.exitCode = 1;
} else {
  for (const [index, file] of sourceFiles.entries()) {
    const target = `${String(9001 + index).padStart(4, "0")}_${file.slice(5)}`;
    await cp(resolve(sourceDirectory, file), resolve(targetDirectory, target));
  }
  console.log(`Prepared ${sourceFiles.length} reusable auth migrations.`);
}
