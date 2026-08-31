import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

test("the client runtime has no Cloudflare binding or secret imports", async () => {
  const source = await readFile(new URL("../app/hooks/edu-track.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /cloudflare:|CLOUDFLARE|D1Database|API_TOKEN|SECRET/);
});

test("the checked-in Wrangler configuration contains no deployment identifiers", async () => {
  for (const fileName of ["wrangler.jsonc", "wrangler.example.jsonc"]) {
    const source = await readFile(new URL(`../${fileName}`, import.meta.url), "utf8");
    assert.match(source, /database_id\s*":\s*"REPLACE_WITH_D1_DATABASE_ID"/);
    assert.match(source, /CLOUDFLARE_ACCESS_AUD\s*":\s*"REPLACE_WITH_ACCESS_AUD"/);
    assert.match(source, /CLOUDFLARE_ACCOUNT_ID\s*":\s*"REPLACE_WITH_CLOUDFLARE_ACCOUNT_ID"/);
    assert.match(source, /CLOUDFLARE_ACCESS_GROUP_ID\s*":\s*"REPLACE_WITH_ACCESS_GROUP_ID"/);
    assert.doesNotMatch(source, /edu\.zeren\.app/);
  }
});

test("the demo Wrangler configuration has no production bindings or Access values", async () => {
  const source = await readFile(new URL("../wrangler.demo.jsonc", import.meta.url), "utf8");
  assert.doesNotMatch(source, /d1_databases|CLOUDFLARE_ACCESS|CLOUDFLARE_API_TOKEN|database_id|account_id|group_id/i);
  assert.match(source, /tuition360-portfolio/);
  assert.match(source, /worker\/demo\.ts/);
});

test("the production caller uses resource APIs and the demo output has no server auth", async () => {
  const remoteSource = await readFile(new URL("../app/data/remote-storage.ts", import.meta.url), "utf8");
  assert.doesNotMatch(remoteSource, /\/api\/state/);
  assert.match(remoteSource, /\/api\/\$\{resource\}/);

  async function bundleFiles(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const location = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
      if (entry.isDirectory()) files.push(...await bundleFiles(location));
      else files.push(location);
    }
    return files;
  }
  for (const file of await bundleFiles(new URL("../dist/", import.meta.url))) {
    const contents = await readFile(file, "utf8");
    assert.doesNotMatch(contents, /@zeren\/reusable-auth|CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCESS_AUD|CLOUDFLARE_ACCESS_TEAM_DOMAIN/);
  }
});
