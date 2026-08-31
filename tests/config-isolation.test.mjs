import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
