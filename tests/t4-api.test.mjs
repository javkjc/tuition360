import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";

import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { handleAssignmentRequest, assignmentMutationPermissions } from "../worker/assignment-api.ts";

const environment = {
  DB: {},
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

test("take-home mutations use assignments.manage and reads use assignments.read", () => {
  assert.deepEqual(assignmentMutationPermissions("create"), ["assignments.manage"]);
  assert.deepEqual(assignmentMutationPermissions("update"), ["assignments.manage"]);
  assert.deepEqual(assignmentMutationPermissions("complete"), ["assignments.manage"]);
});

test("assignment reads require the reusable auth boundary", async () => {
  const response = await handleAssignmentRequest(new Request("https://tuition.example.invalid/api/assignments"), environment, []);
  assert.equal(response?.status, 401);
  assert.deepEqual(await response?.json(), { error: "authentication_required" });
});

test("assignment mutations authorize before parsing spoofable ownership fields", async () => {
  const response = await handleAssignmentRequest(new Request("https://tuition.example.invalid/api/assignments", {
    method: "POST",
    headers: { Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ studentId: "STU-0002", enrolmentId: "ENR-other", assignment: { lessonSessionId: "ENR-j-2-LES-06", instructions: "spoofed" } }),
  }), environment, []);
  assert.equal(response?.status, 401);
  assert.deepEqual(await response?.json(), { error: "authentication_required" });
});

test("generic assignment PUT is retired", async () => {
  const response = await handleAssignmentRequest(new Request("https://tuition.example.invalid/api/assignments/THA-1", { method: "PUT" }), environment, ["THA-1"]);
  assert.equal(response?.status, 410);
  assert.equal(response?.headers.get("Allow"), "GET, POST, PATCH");
});

test("cross-origin assignment mutations fail before authorization work", async () => {
  const response = await handleAssignmentRequest(new Request("https://tuition.example.invalid/api/assignments", {
    method: "POST",
    headers: { Origin: "https://evil.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ assignment: { lessonSessionId: "ENR-j-2-LES-06", instructions: "not saved" }, expectedRevision: 0 }),
  }), environment, []);
  assert.equal(response?.status, 403);
  assert.deepEqual(await response?.json(), { error: "cross_origin_request" });
});

test("authenticated production completion retry is idempotent across stale revisions", async () => {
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
  const created = service.createTakeHomeAssignment("ENR-j-2-LES-06", { instructions: "Read the words aloud." });
  service.completeTakeHomeAssignment(created.id, created.revision);
  const snapshot = local.getSnapshot();
  const assignment = snapshot.takeHomeAssignments[0];
  const payloadRow = (collection, id) => {
    const items = collection === "assignments" ? snapshot.takeHomeAssignments : collection === "lessons" ? snapshot.lessonSessions : collection === "enrolments" ? snapshot.enrolments : collection === "templates" ? snapshot.lessonTemplates : [];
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
              if (sql.includes("FROM tuition360_take_home_assignments")) return payloadRow("assignments", values[0]);
              if (sql.includes("FROM tuition360_lesson_sessions")) return payloadRow("lessons", values[0]);
              if (sql.includes("FROM tuition360_enrolments")) return payloadRow("enrolments", values[0]);
              if (sql.includes("FROM tuition360_lesson_templates")) return payloadRow("templates", values[0]);
              return null;
            },
            async all() {
              if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "TEACHER", name: "Teacher", description: null, is_system: 0, manifest_key: "TEACHER", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
              if (sql.includes("SELECT DISTINCT p.key")) return { results: [{ key: "assignments.manage" }] };
              if (sql.includes("FROM tuition360_take_home_assignments")) return { results: [payloadRow("assignments", assignment.id)] };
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
  const response = await handleAssignmentRequest(new Request(`https://tuition.example.invalid/api/assignments/${assignment.id}/complete`, {
    method: "POST",
    headers: { Origin: "https://tuition.example.invalid", "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" },
    body: JSON.stringify({ expectedRevision: 2, revision: 1 }),
  }), { ...environment, DB: database }, [assignment.id, "complete"], { keySet: async () => publicKey });
  assert.equal(response?.status, 200);
  const body = await response?.json();
  assert.equal(body.revision, 3);
});
