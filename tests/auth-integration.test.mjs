import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { authorizeTuition360Request } from "../worker/integration/access-control/route-guard.ts";

async function createIdentityToken(privateKey, email) {
  return new SignJWT({ email })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://access.example.invalid")
    .setAudience("tuition360-test-audience")
    .setIssuedAt(1700000000)
    .setExpirationTime(4102444800)
    .sign(privateKey);
}

function createAuthDatabase(status, permissions, role, staffId = "STF-1") {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
              if (sql.includes("FROM tuition360_staff_identities")) return staffId === null ? null : { staff_id: staffId };
              if (sql.includes("FROM users")) return { id: "user-1", email: "teacher@example.invalid", display_name: "Demo Teacher", status, created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
              return null;
            },
            async all() {
              if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: role, name: role, description: null, is_system: role === "SUPER_ADMIN" ? 1 : 0, manifest_key: role, source: role === "SUPER_ADMIN" ? "SYSTEM" : "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
              if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

test("valid Access identity and active user permissions authorize without trusting request body", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await createIdentityToken(privateKey, "teacher@example.invalid");
  const result = await authorizeTuition360Request(
    new Request("https://tuition.example.invalid/api/students", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    { DB: createAuthDatabase("ACTIVE", ["students.read"], "TEACHER"), CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid", CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience" },
    "students.read",
    { keySet: async () => publicKey },
  );
  assert.equal(result instanceof Response, false);
  if (!(result instanceof Response)) {
    assert.equal(result.actor.permissions.includes("students.read"), true);
    assert.equal(result.staffId, "STF-1");
  }
});

test("an identity with no linked staff record is rejected with a clear, specific error", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await createIdentityToken(privateKey, "teacher@example.invalid");
  const unlinked = await authorizeTuition360Request(
    new Request("https://tuition.example.invalid/api/students", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    {
      DB: createAuthDatabase("ACTIVE", ["students.read"], "TEACHER", null),
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
      CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
    },
    "students.read",
    { keySet: async () => publicKey },
  );
  assert.ok(unlinked instanceof Response);
  assert.equal(unlinked.status, 403);
  assert.deepEqual(await unlinked.json(), {
    error: "staff_identity_not_linked",
    message: "This account is not linked to a Tuition360 staff record.",
  });
});

test("inactive users and missing permissions fail closed", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await createIdentityToken(privateKey, "teacher@example.invalid");
  const inactive = await authorizeTuition360Request(
    new Request("https://tuition.example.invalid/api/students", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    { DB: createAuthDatabase("DISABLED", ["students.manage"], "TEACHER"), CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid", CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience" },
    "students.manage",
    { keySet: async () => publicKey },
  );
  assert.deepEqual(await inactive.json(), { error: "authorization_denied" });

  const denied = await authorizeTuition360Request(
    new Request("https://tuition.example.invalid/api/students", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    { DB: createAuthDatabase("ACTIVE", ["students.read"], "TEACHER"), CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid", CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience" },
    "students.manage",
    { keySet: async () => publicKey },
  );
  assert.deepEqual(await denied.json(), { error: "permission_denied" });
});

test("SUPER_ADMIN remains module-owned and can resolve an application permission", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await createIdentityToken(privateKey, "teacher@example.invalid");
  const result = await authorizeTuition360Request(
    new Request("https://tuition.example.invalid/api/reports", { headers: { "Cf-Access-Jwt-Assertion": token } }),
    { DB: createAuthDatabase("ACTIVE", ["reports.publish"], "SUPER_ADMIN"), CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid", CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience" },
    "reports.publish",
    { keySet: async () => publicKey },
  );
  assert.equal(result instanceof Response, false);
});

test("lesson read and manage permissions are enforced by the reusable auth boundary", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await createIdentityToken(privateKey, "teacher@example.invalid");
  const environment = { DB: createAuthDatabase("ACTIVE", ["lessons.read", "lessons.manage"], "TEACHER"), CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid", CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience" };
  const read = await authorizeTuition360Request(new Request("https://tuition.example.invalid/api/lessons", { headers: { "Cf-Access-Jwt-Assertion": token } }), environment, "lessons.read", { keySet: async () => publicKey });
  const manage = await authorizeTuition360Request(new Request("https://tuition.example.invalid/api/lessons/lesson", { method: "PATCH", headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid" } }), environment, "lessons.manage", { keySet: async () => publicKey, mutation: true });
  assert.equal(read instanceof Response, false);
  assert.equal(manage instanceof Response, false);
  const denied = await authorizeTuition360Request(new Request("https://tuition.example.invalid/api/lessons/lesson", { headers: { "Cf-Access-Jwt-Assertion": token } }), { ...environment, DB: createAuthDatabase("ACTIVE", ["lessons.read"], "TEACHER") }, "lessons.manage", { keySet: async () => publicKey });
  assert.deepEqual(await denied.json(), { error: "permission_denied" });
});
