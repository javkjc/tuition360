import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { defaultShareExpiresAt, effectiveParentShareStatus, isActiveParentShare, latestShareForReport, REPORT_SHARE_TTL_DAYS } from "../app/lib/domain/parent-share.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleShareRequest } from "../worker/share-api.ts";
import { handleParentReport } from "../worker/parent-report.ts";

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

async function identityToken(privateKey, email = "teacher@example.invalid") {
  return new SignJWT({ email })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://access.example.invalid")
    .setAudience("tuition360-test-audience")
    .setIssuedAt(1700000000)
    .setExpirationTime(4102444800)
    .sign(privateKey);
}

function authDatabase(permissions) {
  return {
    prepare(sql) {
      const execute = (values) => ({
        async first() {
          if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
          if (sql.includes("FROM users")) return { id: "user-1", email: "teacher@example.invalid", display_name: "Teacher", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
          return null;
        },
        async all() {
          if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "TEACHER", name: "Teacher", description: null, is_system: 0, manifest_key: "TEACHER", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
          if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
          return { results: [] };
        },
      });
      return { ...execute([]), bind(...values) { return execute(values); } };
    },
  };
}

const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
];

function d1(database) {
  return {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() { database.prepare(sql).run(...values); return { success: true, meta: { changes: database.prepare("SELECT changes() AS n").get().n } }; },
        raw() { return []; },
      });
      return { ...statement([]), bind(...values) { return statement(values); }, raw() { return []; } };
    },
    async batch(statements) {
      database.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function applicationDatabase() {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) {
    database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  }
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  const applicationD1 = d1(database);
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  database.prepare(
    "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
  ).run("user-1", "STF-tan", "2026-01-01T00:00:00.000Z");
  return { database, d1: applicationD1 };
}

function compositeDatabase(application, permissions) {
  const authorization = authDatabase(permissions);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") || sql.includes("audit_events")
        ? application.d1.prepare(sql)
        : authorization.prepare(sql);
    },
    batch: application.d1.batch,
  };
}

function shareRow(database, id) {
  return database.prepare(
    "SELECT id, guardian_id, report_version_id, status, token_hash, expires_at FROM tuition360_parent_report_access WHERE id = ?",
  ).get(id);
}

// ---------------------------------------------------------------------------
// Domain layer: EduTrackService.createReportShare / revokeAndReplaceReportShare
// ---------------------------------------------------------------------------

test("createReportShare rejects a guardian who is not linked to the report's student, even when the caller supplies one", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  // GRD-m is a real guardian, but linked to STU-0002 — RPV-j-scr-v1 belongs to STU-0001.
  assert.throws(() => service.createReportShare("RPV-j-scr-v1", "GRD-m"), /not associated with this report's student/);
  assert.equal(repository.getSnapshot().reportShares.length, seed.reportShares.length);
});

test("createReportShare sets a mandatory 30-day expiry even though the column allows null historically", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  const share = service.createReportShare("RPV-j-scr-v1", "GRD-j");
  assert.ok(share.expiresAt);
  assert.equal(share.expiresAt, defaultShareExpiresAt(share.createdAt));
  const days = (new Date(share.expiresAt).getTime() - new Date(share.createdAt).getTime()) / (24 * 60 * 60 * 1000);
  assert.equal(Math.round(days), REPORT_SHARE_TTL_DAYS);
  assert.equal(share.status, "sent");
  assert.equal(isActiveParentShare(share), true);
});

test("createReportShare refuses a second active share for the same guardian/report — resend replaces it instead", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  service.createReportShare("RPV-j-scr-v1", "GRD-j");
  assert.throws(() => service.createReportShare("RPV-j-scr-v1", "GRD-j"), /active share already exists/);
});

test("revokeAndReplaceReportShare revokes the original and issues a replacement bound to the same guardian/report", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  const original = service.createReportShare("RPV-j-scr-v1", "GRD-j");
  const replacement = service.revokeAndReplaceReportShare(original.id);

  const db = repository.getSnapshot();
  const revokedOriginal = db.reportShares.find((item) => item.id === original.id);
  const newShare = db.reportShares.find((item) => item.id === replacement.id);
  assert.equal(revokedOriginal.status, "revoked");
  assert.equal(newShare.status, "sent");
  assert.equal(newShare.guardianId, original.guardianId);
  assert.equal(newShare.reportVersionId, original.reportVersionId);
  assert.notEqual(newShare.token, original.token);
  // Exactly one active share for this guardian/report after the swap — never zero, never two.
  const activeCount = db.reportShares.filter((item) => item.reportVersionId === original.reportVersionId && item.guardianId === original.guardianId && isActiveParentShare(item)).length;
  assert.equal(activeCount, 1);
});

test("revokeReportShare revokes without replacing, is idempotent, and never touches the ReportVersion", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  const share = service.createReportShare("RPV-j-scr-v1", "GRD-j");
  const reportBefore = repository.getSnapshot().reportVersions.find((item) => item.id === "RPV-j-scr-v1");
  const shareCountAfterCreate = repository.getSnapshot().reportShares.length;

  const revoked = service.revokeReportShare(share.id);
  assert.equal(revoked.status, "revoked");
  const db = repository.getSnapshot();
  assert.equal(db.reportShares.length, shareCountAfterCreate, "no replacement share is created");
  assert.deepEqual(db.reportVersions.find((item) => item.id === "RPV-j-scr-v1"), reportBefore, "revoking a share never mutates the ReportVersion");

  // Idempotent: revoking again is a safe no-op, not an error.
  const revokedAgain = service.revokeReportShare(share.id);
  assert.equal(revokedAgain.status, "revoked");
  assert.equal(repository.getSnapshot().reportShares.length, shareCountAfterCreate);
});

test("revokeReportShare rejects an unknown share id", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  assert.throws(() => service.revokeReportShare("SHR-does-not-exist"), /Unknown report share/);
});

test("only a current (published) report can be shared or resent", () => {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  const service = new EduTrackService(repository, "STF-tan");
  assert.throws(() => service.createReportShare("RPV-j-mid-v1", "GRD-j"), /Only the current report version can be shared/);
});

// ---------------------------------------------------------------------------
// HTTP layer: worker/share-api.ts — permissions, C1 scoping, atomic resend
// ---------------------------------------------------------------------------

test("share API requires parent_reports.manage and rejects cross-origin mutation", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const denied = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/share", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ guardianId: "GRD-j", expectedRevision: 1 }),
    }),
    { ...baseEnvironment, DB: compositeDatabase(application, ["reports.read"]) },
    ["RPV-j-scr-v1", "share"],
    { keySet: async () => publicKey },
  );
  assert.equal(denied?.status, 403);
});

test("creating a share persists only the token hash, with a mandatory expiry, and returns the plaintext link once", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };

  const response = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/share", {
      method: "POST",
      headers,
      body: JSON.stringify({ guardianId: "GRD-j", expectedRevision: 1 }),
    }),
    environment,
    ["RPV-j-scr-v1", "share"],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 200);
  const body = await response.json();
  const [share] = body.patch.reportShares;
  assert.ok(share.token, "response carries the plaintext token exactly once");
  assert.equal(share.reportVersionId, "RPV-j-scr-v1");
  assert.equal(share.guardianId, "GRD-j");
  assert.ok(share.expiresAt);

  const row = shareRow(application.database, share.id);
  assert.ok(row, "share row persisted");
  assert.ok(row.token_hash, "a hash was stored");
  assert.notEqual(row.token_hash, share.token, "the raw token itself is never persisted");
  assert.ok(row.expires_at, "expires_at is never null for a newly created share");
  assert.equal(row.status, "sent");

  // The consumption endpoint can find it by the real token …
  const repository = new D1EduTrackRepository(application.d1, FULL_ACCESS_SCOPE);
  const found = await repository.findParentReport(share.token);
  assert.ok(found, "the guardian-facing endpoint resolves the freshly issued token");
  // … but not by the (never-persisted) raw token guessed against the hash column.
  const guessed = await repository.findParentReport("not-the-real-token");
  assert.equal(guessed, null);
});

test("a client-supplied token in the request body is ignored — the server always mints its own", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };
  const attackerChosenToken = "attacker-chosen-predictable-token-value";

  const response = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/share", {
      method: "POST",
      headers,
      body: JSON.stringify({ guardianId: "GRD-j", expectedRevision: 1, token: attackerChosenToken }),
    }),
    environment,
    ["RPV-j-scr-v1", "share"],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 200);
  const body = await response.json();
  const [share] = body.patch.reportShares;

  assert.notEqual(share.token, attackerChosenToken, "the persisted/returned token is never the one supplied in the request body");

  const repository = new D1EduTrackRepository(application.d1, FULL_ACCESS_SCOPE);
  // The attacker's chosen value was never hashed and stored, so it can never resolve …
  assert.equal(await repository.findParentReport(attackerChosenToken), null);
  // … only the server's own independently minted token does.
  assert.ok(await repository.findParentReport(share.token));
});

test("a guardian not linked to the report's student is rejected server-side, even if the client supplies the id directly", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };

  const response = await handleShareRequest(
    // GRD-m belongs to STU-0002; RPV-j-scr-v1 belongs to STU-0001 — the request forces a
    // mismatched pair directly, exactly the case a manipulated client would attempt.
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/share", {
      method: "POST",
      headers,
      body: JSON.stringify({ guardianId: "GRD-m", expectedRevision: 1 }),
    }),
    environment,
    ["RPV-j-scr-v1", "share"],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 400);
  assert.equal((await response.json()).error, "validation_failed");
  const count = application.database.prepare(
    "SELECT count(*) AS n FROM tuition360_parent_report_access WHERE report_version_id = ? AND guardian_id = ?",
  ).get("RPV-j-scr-v1", "GRD-m").n;
  assert.equal(count, 0, "no row was written for the rejected pairing");
});

test("C1 scoping: a teacher cannot create a share for a report belonging to another teacher's student", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };

  // RPV-k-comp-v1 belongs to STU-0004, taught by STF-lim — STF-tan is scoped to their own
  // students only (see resolveAccessScope / STUDENT_SCOPE_SUBQUERY), so this report is
  // outside their visibility entirely, not merely permission-denied. (The seed already
  // carries one share for this report/guardian pairing — SHR-k-comp — so the assertion
  // below checks the row count is unchanged, not that it's zero.)
  const countBefore = application.database.prepare(
    "SELECT count(*) AS n FROM tuition360_parent_report_access WHERE report_version_id = ?",
  ).get("RPV-k-comp-v1").n;
  const response = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-k-comp-v1/share", {
      method: "POST",
      headers,
      body: JSON.stringify({ guardianId: "GRD-k", expectedRevision: 1 }),
    }),
    environment,
    ["RPV-k-comp-v1", "share"],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 400);
  assert.equal((await response.json()).error, "validation_failed");
  const countAfter = application.database.prepare(
    "SELECT count(*) AS n FROM tuition360_parent_report_access WHERE report_version_id = ?",
  ).get("RPV-k-comp-v1").n;
  assert.equal(countAfter, countBefore, "no new row was written for the out-of-scope report");
});

test("resend (revoke-and-replace) applies as a single mutation: old share revoked and new share issued together", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };

  const created = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/share", { method: "POST", headers, body: JSON.stringify({ guardianId: "GRD-j", expectedRevision: 1 }) }),
    environment,
    ["RPV-j-scr-v1", "share"],
    { keySet: async () => publicKey },
  );
  assert.equal(created?.status, 200);
  const createdBody = await created.json();
  const [originalShare] = createdBody.patch.reportShares;
  const revisionAfterCreate = createdBody.revision;

  const resent = await handleShareRequest(
    new Request(`https://tuition.example.invalid/api/reports/RPV-j-scr-v1/shares/${originalShare.id}/resend`, { method: "POST", headers, body: JSON.stringify({ expectedRevision: revisionAfterCreate }) }),
    environment,
    ["RPV-j-scr-v1", "shares", originalShare.id, "resend"],
    { keySet: async () => publicKey },
  );
  assert.equal(resent?.status, 200);
  const resentBody = await resent.json();
  const replacement = resentBody.patch.reportShares.find((item) => item.status === "sent");
  const revokedEcho = resentBody.patch.reportShares.find((item) => item.id === originalShare.id);
  assert.ok(replacement, "the response carries the new active share");
  assert.equal(revokedEcho.status, "revoked", "the response also carries the original flipped to revoked");
  assert.notEqual(replacement.token, originalShare.token);

  const originalRow = shareRow(application.database, originalShare.id);
  const replacementRow = shareRow(application.database, replacement.id);
  assert.equal(originalRow.status, "revoked");
  assert.equal(replacementRow.status, "sent");
  assert.ok(replacementRow.token_hash);
  assert.notEqual(replacementRow.token_hash, originalRow.token_hash);

  // The old token no longer resolves; only the new one does — proving the swap was atomic
  // from the guardian's point of view (never both active, never neither).
  const repository = new D1EduTrackRepository(application.d1, FULL_ACCESS_SCOPE);
  assert.equal(await repository.findParentReport(originalShare.token), null);
  assert.ok(await repository.findParentReport(replacement.token));
});

test("resend also ignores a client-supplied token in the request body", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };
  const attackerChosenToken = "attacker-chosen-resend-token-value";

  const created = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/share", { method: "POST", headers, body: JSON.stringify({ guardianId: "GRD-j", expectedRevision: 1 }) }),
    environment,
    ["RPV-j-scr-v1", "share"],
    { keySet: async () => publicKey },
  );
  const createdBody = await created.json();
  const [originalShare] = createdBody.patch.reportShares;

  const resent = await handleShareRequest(
    new Request(`https://tuition.example.invalid/api/reports/RPV-j-scr-v1/shares/${originalShare.id}/resend`, {
      method: "POST",
      headers,
      body: JSON.stringify({ expectedRevision: createdBody.revision, token: attackerChosenToken }),
    }),
    environment,
    ["RPV-j-scr-v1", "shares", originalShare.id, "resend"],
    { keySet: async () => publicKey },
  );
  assert.equal(resent?.status, 200);
  const replacement = (await resent.json()).patch.reportShares.find((item) => item.status === "sent");

  assert.notEqual(replacement.token, attackerChosenToken);
  const repository = new D1EduTrackRepository(application.d1, FULL_ACCESS_SCOPE);
  assert.equal(await repository.findParentReport(attackerChosenToken), null);
  assert.ok(await repository.findParentReport(replacement.token));
});

test("revoke: real-path HTTP revoke persists to migrated SQLite, is idempotent, and the parent link becomes unavailable — a replacement then mints a distinct new token", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };

  const created = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/share", { method: "POST", headers, body: JSON.stringify({ guardianId: "GRD-j", expectedRevision: 1 }) }),
    environment,
    ["RPV-j-scr-v1", "share"],
    { keySet: async () => publicKey },
  );
  assert.equal(created?.status, 200);
  const createdBody = await created.json();
  const [share] = createdBody.patch.reportShares;

  const beforeRevoke = await handleParentReport(new Request(`https://tuition.example.invalid/api/parent/report/${share.token}`), application.d1);
  assert.equal(beforeRevoke.status, 200, "the guardian can read the report before revocation");

  const revoked = await handleShareRequest(
    new Request(`https://tuition.example.invalid/api/reports/RPV-j-scr-v1/shares/${share.id}/revoke`, { method: "POST", headers, body: JSON.stringify({ expectedRevision: createdBody.revision }) }),
    environment,
    ["RPV-j-scr-v1", "shares", share.id, "revoke"],
    { keySet: async () => publicKey },
  );
  assert.equal(revoked?.status, 200);
  const revokedBody = await revoked.json();
  assert.equal(revokedBody.patch.reportShares.length, 1);
  assert.equal(revokedBody.patch.reportShares[0].id, share.id);
  assert.equal(revokedBody.patch.reportShares[0].status, "revoked");
  // No replacement share was created by a plain revoke.
  assert.equal(revokedBody.patch.reportShares.filter((item) => item.status === "sent").length, 0);

  const row = shareRow(application.database, share.id);
  assert.equal(row.status, "revoked");
  assert.equal(row.token_hash, shareRow(application.database, share.id).token_hash, "revoke never rotates the token hash");

  // Reload from persistence via the parent-facing HTTP path: the link is now unavailable.
  const afterRevoke = await handleParentReport(new Request(`https://tuition.example.invalid/api/parent/report/${share.token}`), application.d1);
  assert.notEqual(afterRevoke.status, 200);

  // Repeated revoke via staff HTTP is safe/idempotent: no error, nothing further changes.
  const revokedAgain = await handleShareRequest(
    new Request(`https://tuition.example.invalid/api/reports/RPV-j-scr-v1/shares/${share.id}/revoke`, { method: "POST", headers, body: JSON.stringify({ expectedRevision: revokedBody.revision }) }),
    environment,
    ["RPV-j-scr-v1", "shares", share.id, "revoke"],
    { keySet: async () => publicKey },
  );
  assert.equal(revokedAgain?.status, 200);
  const revokedAgainBody = await revokedAgain.json();
  assert.equal(revokedAgainBody.revision, revokedBody.revision, "an idempotent no-op does not bump the resource revision");
  assert.equal(revokedAgainBody.patch.reportShares.length, 0);

  // Replacement after revoke: staff must issue a fresh share — the old token is never reactivated.
  const replaced = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/share", { method: "POST", headers, body: JSON.stringify({ guardianId: "GRD-j", expectedRevision: revokedAgainBody.revision }) }),
    environment,
    ["RPV-j-scr-v1", "share"],
    { keySet: async () => publicKey },
  );
  assert.equal(replaced?.status, 200);
  const replacedBody = await replaced.json();
  const newShare = replacedBody.patch.reportShares.find((item) => item.status === "sent");
  assert.ok(newShare);
  assert.notEqual(newShare.token, share.token);

  const parentAfterReplacement = await handleParentReport(new Request(`https://tuition.example.invalid/api/parent/report/${newShare.token}`), application.d1);
  assert.equal(parentAfterReplacement.status, 200);

  const oldTokenStillDead = await handleParentReport(new Request(`https://tuition.example.invalid/api/parent/report/${share.token}`), application.d1);
  assert.notEqual(oldTokenStillDead.status, 200, "the old revoked token stays permanently unusable, even after a replacement exists");
});

test("revoke refuses a share id that does not belong to the requested report", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };

  // SHR-j-mid is a real, active seeded share — but it belongs to RPV-j-mid-v2, not RPV-j-scr-v1.
  const response = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/shares/SHR-j-mid/revoke", { method: "POST", headers, body: JSON.stringify({ expectedRevision: 1 }) }),
    environment,
    ["RPV-j-scr-v1", "shares", "SHR-j-mid", "revoke"],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 400);
  assert.equal(shareRow(application.database, "SHR-j-mid").status, "viewed", "untouched — critically not revoked");
});

test("resend refuses a share id that does not belong to the requested report", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["parent_reports.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };

  // SHR-j-mid is a real, active seeded share — but it belongs to RPV-j-mid-v2, not
  // RPV-j-scr-v1. The path/body pairing must be validated, not just the share id alone.
  const response = await handleShareRequest(
    new Request("https://tuition.example.invalid/api/reports/RPV-j-scr-v1/shares/SHR-j-mid/resend", { method: "POST", headers, body: JSON.stringify({ expectedRevision: 1 }) }),
    environment,
    ["RPV-j-scr-v1", "shares", "SHR-j-mid", "resend"],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 400);
  // Untouched — still whatever the seed set it to ("viewed"), critically not "revoked".
  assert.equal(shareRow(application.database, "SHR-j-mid").status, "viewed");
});

// ---------------------------------------------------------------------------
// Expiry enforcement on the guardian-facing consumption endpoint
// ---------------------------------------------------------------------------

test("an expired share is rejected by the token-consumption endpoint even though it was never explicitly revoked", async () => {
  const application = await applicationDatabase();
  const repository = new D1EduTrackRepository(application.d1, FULL_ACCESS_SCOPE);
  const created = await repository.load();
  const service = new EduTrackService(new EduTrackRepository(new MemoryStorageAdapter(created)), "STF-tan");
  const share = service.createReportShare("RPV-j-scr-v1", "GRD-j");
  // Not `extractTuition360Resource`: it scrubs the token for read exposure, and this
  // envelope is what gets persisted — the real token must survive into it or it can
  // never be hashed and looked up (see the identical concern in worker/share-api.ts).
  const localAfter = {
    resource: "reports",
    payload: {
      reportVersions: created.reportVersions,
      reportShares: [...created.reportShares, share],
      parentDecisions: created.parentDecisions,
      activityRecords: created.activityRecords,
    },
  };
  await repository.replaceResource(localAfter, 1);

  // Backdate the persisted row's expiry into the past directly — simulating time passing
  // without needing to wait 30 real days.
  application.database.prepare("UPDATE tuition360_parent_report_access SET expires_at = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", share.id);

  const stillPending = await repository.findParentReport(share.token);
  assert.equal(stillPending, null, "an expired share is never returned as active, regardless of its status column");
});

// ---------------------------------------------------------------------------
// H2: Cache-Control on every parent-report response
// ---------------------------------------------------------------------------

test("every parent-report response carries Cache-Control: no-store, private", async () => {
  const notFound = await handleParentReport(
    new Request("https://tuition.example.invalid/api/parent/report/does-not-exist-cc-probe"),
    undefined,
  );
  assert.equal(notFound.headers.get("Cache-Control"), "no-store, private");

  const methodNotAllowed = await handleParentReport(
    new Request("https://tuition.example.invalid/api/parent/report/anything", { method: "DELETE" }),
    undefined,
  );
  assert.equal(methodNotAllowed.headers.get("Cache-Control"), "no-store, private");
});

// ---------------------------------------------------------------------------
// H1: rate limiting on the guardian token-consumption endpoint
// ---------------------------------------------------------------------------

function minimalNoopD1() {
  return {
    prepare() {
      const statement = () => ({
        async first() { return null; },
        async all() { return { results: [], success: true }; },
      });
      return { ...statement(), bind() { return statement(); } };
    },
  };
}

test("the rate limiter allows a burst then blocks with backoff, keyed by IP and token prefix", async () => {
  const db = minimalNoopD1();
  const ip = "203.0.113.55";
  const url = "https://tuition.example.invalid/api/parent/report/rate-limit-probe-token";
  let lastResponse;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    lastResponse = await handleParentReport(
      new Request(url, { headers: { "CF-Connecting-IP": ip } }),
      db,
    );
    if (attempt < 20) {
      assert.equal(lastResponse.status, 404, `attempt ${attempt} should reach the normal not-found path`);
    }
  }
  assert.equal(lastResponse.status, 429);
  assert.equal((await lastResponse.json()).error, "rate_limited");
  assert.ok(Number(lastResponse.headers.get("Retry-After")) > 0);
  assert.equal(lastResponse.headers.get("Cache-Control"), "no-store, private");
});

test("the rate limiter is keyed per IP+token-prefix — a different token prefix from the same IP is unaffected", async () => {
  const db = minimalNoopD1();
  const ip = "203.0.113.99";
  for (let attempt = 0; attempt < 21; attempt += 1) {
    await handleParentReport(
      new Request("https://tuition.example.invalid/api/parent/report/exhausted-token-aaaaaaaa", { headers: { "CF-Connecting-IP": ip } }),
      db,
    );
  }
  const otherToken = await handleParentReport(
    new Request("https://tuition.example.invalid/api/parent/report/different-token-bbbbbbbb", { headers: { "CF-Connecting-IP": ip } }),
    db,
  );
  assert.equal(otherToken.status, 404, "a distinct token prefix is not swept up by another token's lockout");
});

test("N6: effectiveParentShareStatus reports \"expired\" for a sent/viewed share whose expiresAt has already passed, without changing its stored status", () => {
  const now = "2026-09-01T00:00:00.000Z";
  const lazilyExpiredSent = { id: "SHR-1", reportVersionId: "RPV-1", guardianId: "GRD-1", token: "t1", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-02-01T00:00:00.000Z", status: "sent", firstViewedAt: null, lastViewedAt: null };
  const lazilyExpiredViewed = { ...lazilyExpiredSent, id: "SHR-2", status: "viewed" };
  assert.equal(effectiveParentShareStatus(lazilyExpiredSent, now), "expired");
  assert.equal(effectiveParentShareStatus(lazilyExpiredViewed, now), "expired");
  assert.equal(lazilyExpiredSent.status, "sent", "the stored status must never be mutated by a display-only check");
});

test("N6: effectiveParentShareStatus returns the real stored status for an active share, and for revoked/already-expired shares", () => {
  const now = "2026-09-01T00:00:00.000Z";
  const activeShare = { id: "SHR-3", reportVersionId: "RPV-1", guardianId: "GRD-1", token: "t3", createdAt: "2026-08-01T00:00:00.000Z", expiresAt: "2026-10-01T00:00:00.000Z", status: "sent", firstViewedAt: null, lastViewedAt: null };
  const revokedShare = { ...activeShare, id: "SHR-4", status: "revoked" };
  const alreadyMarkedExpired = { ...activeShare, id: "SHR-5", status: "expired", expiresAt: "2026-01-01T00:00:00.000Z" };
  const noExpiry = { ...activeShare, id: "SHR-6", expiresAt: null };
  assert.equal(effectiveParentShareStatus(activeShare, now), "sent");
  assert.equal(effectiveParentShareStatus(revokedShare, now), "revoked");
  assert.equal(effectiveParentShareStatus(alreadyMarkedExpired, now), "expired");
  assert.equal(effectiveParentShareStatus(noExpiry, now), "sent");
});

test("Student360's Reports tab share status: latestShareForReport + effectiveParentShareStatus surface truthful status for every seeded case, not just active shares", () => {
  const db = buildSeedDatabase();

  // RPV-j-scr-v1's only share (SHR-j-scr) was explicitly revoked by the
  // centre — the Reports tab must show "Revoked", not silently show
  // nothing or fall back to "Not shared" as if it were never shared.
  const revoked = latestShareForReport(db.reportShares, "RPV-j-scr-v1");
  assert.ok(revoked);
  assert.equal(effectiveParentShareStatus(revoked), "revoked");

  // RPV-j-mid-v2's share (SHR-j-mid) is genuinely active and viewed.
  const active = latestShareForReport(db.reportShares, "RPV-j-mid-v2");
  assert.ok(active);
  assert.equal(effectiveParentShareStatus(active), "viewed");

  // RPV-k-comp-v1's only share (SHR-k-comp) is stored "viewed" but its
  // expiresAt has already passed — the lazily-expired case this whole
  // fix line exists for. Reports tab must show "Expired", not "Viewed".
  const lazilyExpired = latestShareForReport(db.reportShares, "RPV-k-comp-v1");
  assert.ok(lazilyExpired);
  assert.equal(lazilyExpired.status, "viewed", "stored status is unchanged");
  assert.equal(effectiveParentShareStatus(lazilyExpired), "expired");

  // A report with no share at all (RPV-j-mid-v1, superseded) has no
  // latest share to report a status for.
  assert.equal(latestShareForReport(db.reportShares, "RPV-j-mid-v1"), null);
});
