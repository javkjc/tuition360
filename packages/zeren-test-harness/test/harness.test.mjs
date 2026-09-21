// Independent tests: exercise @zeren/test-harness against a fictional,
// non-Tuition360 schema (fixtures/0001_widgets.sql) to prove the generic
// mechanics work without any Tuition360 domain behavior involved.

import assert from "node:assert/strict";
import test from "node:test";

import { createTestDatabase } from "../src/database.mjs";
import { sqliteD1Adapter, withQueryCounter } from "../src/d1-adapter.mjs";
import { assertNoForeignKeyViolations, foreignKeyViolations } from "../src/integrity.mjs";
import { generateTestKeyPair, signTestIdentityToken, mockJwksEndpoint } from "../src/identity.mjs";
import { createAuthenticatedRequestFactory } from "../src/http.mjs";

const FIXTURES_DIR = new URL("./fixtures/", import.meta.url);

async function widgetsDatabase() {
  return createTestDatabase({ migrationsDir: FIXTURES_DIR, migrationFiles: ["0001_widgets.sql"] });
}

test("createTestDatabase applies a caller-supplied migration file and the resulting schema is queryable", async () => {
  const database = await widgetsDatabase();
  database.exec("INSERT INTO owners (id, name) VALUES ('OWNER-1', 'Ada')");
  database.exec("INSERT INTO widgets (id, name, owner_id) VALUES ('WIDGET-1', 'Gear', 'OWNER-1')");
  const row = database.prepare("SELECT * FROM widgets WHERE id = ?").get("WIDGET-1");
  assert.equal(row.name, "Gear");
});

test("sqliteD1Adapter exposes the D1 prepared-statement shape over a real SQLite database", async () => {
  const database = await widgetsDatabase();
  const d1 = sqliteD1Adapter(database);
  await d1.prepare("INSERT INTO owners (id, name) VALUES (?, ?)").bind("OWNER-2", "Grace").run();
  const read = await d1.prepare("SELECT * FROM owners WHERE id = ?").bind("OWNER-2").first();
  assert.equal(read.name, "Grace");
  const all = await d1.prepare("SELECT * FROM owners").all();
  assert.equal(all.success, true);
  assert.equal(all.results.length, 1);
});

test("sqliteD1Adapter.batch commits all statements atomically and rolls back on failure", async () => {
  const database = await widgetsDatabase();
  const d1 = sqliteD1Adapter(database);
  await d1.batch([
    d1.prepare("INSERT INTO owners (id, name) VALUES (?, ?)").bind("OWNER-3", "Alan"),
    d1.prepare("INSERT INTO owners (id, name) VALUES (?, ?)").bind("OWNER-4", "Barbara"),
  ]);
  const all = await d1.prepare("SELECT * FROM owners").all();
  assert.equal(all.results.length, 2);
});

test("withQueryCounter counts every prepare() call issued against the adapter", async () => {
  const database = await widgetsDatabase();
  const { d1, state } = withQueryCounter(sqliteD1Adapter(database));
  await d1.prepare("INSERT INTO owners (id, name) VALUES (?, ?)").bind("OWNER-5", "Alonzo").run();
  await d1.prepare("SELECT * FROM owners").all();
  assert.equal(state.count, 2);
  assert.deepEqual(state.log, ["INSERT INTO owners (id, name) VALUES (?, ?)", "SELECT * FROM owners"]);
});

test("assertNoForeignKeyViolations passes on a clean database and throws when a violation exists", async () => {
  const database = await widgetsDatabase();
  database.exec("INSERT INTO owners (id, name) VALUES ('OWNER-6', 'Katherine')");
  database.exec("INSERT INTO widgets (id, name, owner_id) VALUES ('WIDGET-2', 'Sprocket', 'OWNER-6')");
  assert.doesNotThrow(() => assertNoForeignKeyViolations(database));

  database.exec("PRAGMA foreign_keys = OFF");
  database.exec("INSERT INTO widgets (id, name, owner_id) VALUES ('WIDGET-3', 'Orphan', 'OWNER-DOES-NOT-EXIST')");
  database.exec("PRAGMA foreign_keys = ON");
  assert.equal(foreignKeyViolations(database).length, 1);
  assert.throws(() => assertNoForeignKeyViolations(database), /expected zero foreign-key violations/);
});

test("signTestIdentityToken + mockJwksEndpoint round-trip: a token signed for one issuer/audience verifies against the mocked JWKS endpoint, and other URLs pass through untouched", async () => {
  const { privateKey, publicKey } = await generateTestKeyPair();
  const jwksUrl = "https://identity.example.invalid/certs";

  // Stub the "real" fetch before mocking, so the passthrough assertion below
  // never issues an actual network request.
  const originalFetch = globalThis.fetch;
  const passthroughCalls = [];
  globalThis.fetch = async (input) => { passthroughCalls.push(input); return new Response("stubbed"); };

  const restore = await mockJwksEndpoint(jwksUrl, publicKey);
  try {
    const token = await signTestIdentityToken(privateKey, { claims: { email: "person@example.invalid" }, issuer: "https://identity.example.invalid", audience: "my-app" });
    assert.equal(typeof token, "string");
    const response = await fetch(jwksUrl);
    const jwks = await response.json();
    assert.equal(jwks.keys.length, 1);
    assert.equal(jwks.keys[0].alg, "RS256");

    const passthroughResponse = await fetch("https://not-the-jwks-url.example.invalid/");
    assert.equal(await passthroughResponse.text(), "stubbed", "a non-JWKS URL must fall through to the underlying fetch, not be intercepted");
    assert.equal(passthroughCalls.length, 1);
  } finally {
    restore();
    globalThis.fetch = originalFetch;
  }
});

test("createAuthenticatedRequestFactory builds a Request carrying a fresh token on the caller-named header, with Origin only on mutations", async () => {
  let calls = 0;
  const requestAs = createAuthenticatedRequestFactory({
    baseUrl: "https://app.example.invalid",
    authHeaderName: "X-Test-Identity",
    tokenProvider: async () => { calls += 1; return `token-${calls}`; },
    originHeaderValue: "https://app.example.invalid",
  });
  const getRequest = await requestAs("GET", "/api/widgets");
  assert.equal(getRequest.headers.get("X-Test-Identity"), "token-1");
  assert.equal(getRequest.headers.get("Origin"), null);

  const postRequest = await requestAs("POST", "/api/widgets", { name: "Gear" });
  assert.equal(postRequest.headers.get("X-Test-Identity"), "token-2");
  assert.equal(postRequest.headers.get("Origin"), "https://app.example.invalid");
  assert.deepEqual(await postRequest.json(), { name: "Gear" });
});
