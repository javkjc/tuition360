import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";

import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { handleTakeHomeNoteRequest, takeHomeNoteMutationPermissions } from "../worker/take-home-note-api.ts";

const environment = {
  DB: {},
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

test("take-home note mutations use take_home_notes.manage and reads use take_home_notes.read", () => {
  assert.deepEqual(takeHomeNoteMutationPermissions("create"), ["take_home_notes.manage"]);
  assert.deepEqual(takeHomeNoteMutationPermissions("update"), ["take_home_notes.manage"]);
});

test("take-home note reads require the reusable auth boundary", async () => {
  const response = await handleTakeHomeNoteRequest(new Request("https://tuition.example.invalid/api/take-home-notes"), environment, []);
  assert.equal(response?.status, 401);
  assert.deepEqual(await response?.json(), { error: "authentication_required" });
});

test("take-home note mutations authorize before parsing spoofable ownership fields", async () => {
  const response = await handleTakeHomeNoteRequest(new Request("https://tuition.example.invalid/api/take-home-notes", {
    method: "POST",
    headers: { Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ studentId: "STU-0002", enrolmentId: "ENR-other", note: { lessonSessionId: "ENR-j-2-LES-06", note: "spoofed" } }),
  }), environment, []);
  assert.equal(response?.status, 401);
  assert.deepEqual(await response?.json(), { error: "authentication_required" });
});

test("generic take-home note PUT is retired", async () => {
  const response = await handleTakeHomeNoteRequest(new Request("https://tuition.example.invalid/api/take-home-notes/THN-1", { method: "PUT" }), environment, ["THN-1"]);
  assert.equal(response?.status, 410);
  assert.equal(response?.headers.get("Allow"), "GET, POST, PATCH");
});

test("cross-origin take-home note mutations fail before authorization work", async () => {
  const response = await handleTakeHomeNoteRequest(new Request("https://tuition.example.invalid/api/take-home-notes", {
    method: "POST",
    headers: { Origin: "https://evil.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ note: { lessonSessionId: "ENR-j-2-LES-06", note: "not saved" }, expectedRevision: 0 }),
  }), environment, []);
  assert.equal(response?.status, 403);
  assert.deepEqual(await response?.json(), { error: "cross_origin_request" });
});

test("authenticated production note edit retry is idempotent when nothing changed", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await new SignJWT({ email: "teacher@example.invalid" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://access.example.invalid")
    .setAudience("tuition360-test-audience")
    .setIssuedAt(1700000000)
    .setExpirationTime(4102444800)
    .sign(privateKey);
  const local = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const service = new EduTrackService(local, "STF-tan");
  const note = service.addTakeHomeNote("ENR-j-2-LES-06", { note: "Read the words aloud." });
  const updated = service.editTakeHomeNote(note.id, { note: "Read the words aloud twice." });
  const snapshot = local.getSnapshot();
  const payloadRow = (collection, id) => {
    const items = collection === "assignments" ? snapshot.takeHomeNotes : collection === "lessons" ? snapshot.lessonSessions : collection === "enrolments" ? snapshot.enrolments : collection === "templates" ? snapshot.lessonTemplates : [];
    const entity = items.find((item) => item.id === id);
    return entity ? { id, payload: JSON.stringify(entity) } : null;
  };
  const database = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.includes("FROM users")) return { id: "user-1", email: "teacher@example.invalid", display_name: "Teacher", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
              if (sql.includes("FROM tuition360_staff_identities")) return { staff_id: "STF-tan" };
              if (sql.includes("FROM tuition360_resource_revisions")) return { revision: 3 };
              if (sql.includes("FROM tuition360_take_home_notes")) return payloadRow("assignments", values[0]);
              if (sql.includes("FROM tuition360_lesson_sessions")) return payloadRow("lessons", values[0]);
              if (sql.includes("FROM tuition360_enrolments")) return payloadRow("enrolments", values[0]);
              if (sql.includes("FROM tuition360_lesson_templates")) return payloadRow("templates", values[0]);
              if (sql.includes("FROM tuition360_staff_users")) return { id: "STF-tan" };
              return null;
            },
            async all() {
              if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "TEACHER", name: "Teacher", description: null, is_system: 0, manifest_key: "TEACHER", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
              if (sql.includes("SELECT DISTINCT p.key")) return { results: [{ key: "take_home_notes.manage" }] };
              if (sql.includes("FROM tuition360_take_home_notes")) return { results: [payloadRow("assignments", updated.id)] };
              return { results: [] };
            },
          };
        },
        async all() {
          return this.bind().all();
        },
      };
    },
  };
  const response = await handleTakeHomeNoteRequest(new Request(`https://tuition.example.invalid/api/take-home-notes/${updated.id}`, {
    method: "PATCH",
    headers: { Origin: "https://tuition.example.invalid", "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" },
    body: JSON.stringify({ expectedRevision: 3, note: { note: "Read the words aloud twice." } }),
  }), { ...environment, DB: database }, [updated.id], { keySet: async () => publicKey });
  assert.equal(response?.status, 200);
  const body = await response?.json();
  assert.equal(body.revision, 3);
});
