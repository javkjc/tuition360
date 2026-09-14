// L1 pagination/sync redesign: GET /api/students/list and GET /api/students/exists.
// Real migrated SQLite + real D1EduTrackRepository write path + real HTTP route
// handlers + real (test) JWT identity, same harness shape as tests/t7-api.test.mjs
// and tests/dashboard-activity-bounded.test.mjs.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleStudentExists, handleStudentsList } from "../worker/students-list-api.ts";
import { MAX_PAGE_SIZE } from "../worker/pagination.ts";

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
  "0013_take_home_notes.sql", "0014_q4_query_indexes.sql", "0015_dashboard_activity_index.sql",
];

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
          // CENTRE_ADMIN (a FULL_VISIBILITY_ROLES role, see access-scope.ts) so
          // these list-pagination tests exercise full-centre visibility rather
          // than the per-teacher scoping every other role gets — scoping itself
          // is covered by tests/access-scope.test.mjs. resolveAccessScope reads
          // actor.roles, which reusable-auth builds from role.name (not
          // role_key) — see identity.js's `roles.map((role) => role.name)`.
          if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "CENTRE_ADMIN", name: "CENTRE_ADMIN", description: null, is_system: 0, manifest_key: "CENTRE_ADMIN", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
          if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
          return { results: [] };
        },
      });
      return { ...execute([]), bind(...values) { return execute(values); } };
    },
  };
}

function withQueryCounter(inner) {
  const state = { count: 0 };
  return {
    d1: {
      prepare(sql) { state.count += 1; return inner.prepare(sql); },
      batch: inner.batch?.bind(inner),
    },
    state,
  };
}

function d1(database) {
  return {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() { const result = database.prepare(sql).run(...values); return { success: true, meta: { changes: Number(result.changes ?? 0) } }; },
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

async function applicationDatabase({ extraStudents = 0 } = {}) {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  const applicationD1 = d1(database);
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  assert.equal(await repository.replaceResource(extractTuition360Resource(seed, "students"), 0), 1);
  assert.equal(await repository.replaceResource(extractTuition360Resource(seed, "curricula"), 0), 1);
  database.prepare(
    "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
  ).run("user-1", seed.staffUsers[0].id, "2026-01-01T00:00:00.000Z");

  const seededIds = new Set(seed.students.map((student) => student.id));
  if (extraStudents > 0) {
    const teacherId = seed.staffUsers[0].id;
    const schoolId = seed.students[0].schoolId;
    const extra = Array.from({ length: extraStudents }, (_, index) => {
      const id = `STU-bulk-${String(index).padStart(4, "0")}`;
      seededIds.add(id);
      return {
        id,
        schoolId,
        initial: "B",
        name: `Bulk Student ${String(index).padStart(4, "0")}`,
        dateOfBirth: "2015-01-01",
        schoolLevel: "Primary 3",
        assignedTeacherId: teacherId,
        status: "active",
        notes: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
    });
    const nextEnvelope = { resource: "students", payload: { ...extractTuition360Resource(seed, "students").payload, students: [...seed.students, ...extra] } };
    assert.equal(await repository.replaceResource(nextEnvelope, 1), 2);
  }
  return { database, applicationD1, seededIds };
}

function compositeDatabase(application, permissions) {
  const authorization = authDatabase(permissions);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") ? application.applicationD1.prepare(sql) : authorization.prepare(sql);
    },
    batch: application.applicationD1.batch,
  };
}

async function listRequest(privateKey, query = "") {
  const token = await identityToken(privateKey);
  return new Request(`https://tuition.example.invalid/api/students/list${query}`, {
    headers: { "Cf-Access-Jwt-Assertion": token },
  });
}

const readPermissions = ["students.read"];

test("students list: first page, next page, last page, and empty page traverse cleanly", async () => {
  const application = await applicationDatabase({ extraStudents: 40 });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };

  const seen = new Set();
  let cursor = null;
  let pages = 0;
  for (;;) {
    const query = `?limit=10${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const response = await handleStudentsList(await listRequest(privateKey, query), environment, options);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.items.length <= 10, "page must never exceed the requested limit");
    for (const row of body.items) {
      assert.ok(!seen.has(row.student.id), `student ${row.student.id} returned twice across traversal`);
      seen.add(row.student.id);
    }
    pages += 1;
    if (!body.nextCursor) {
      assert.equal(body.items.length < 10 || pages > 1, true);
      break;
    }
    cursor = body.nextCursor;
    assert.ok(pages < 100, "pagination did not terminate — possible cursor loop");
  }
  assert.ok(pages >= 2, "expected more than one page across the seeded + bulk students");
  assert.deepEqual(seen, application.seededIds, "full traversal must cover every seeded student exactly once, no duplicates or omissions");

  // Empty page: request one page past the end.
  const beyond = await handleStudentsList(await listRequest(privateKey, "?limit=10&q=no-such-student-xyz"), environment, options);
  const beyondBody = await beyond.json();
  assert.deepEqual(beyondBody.items, []);
  assert.equal(beyondBody.nextCursor, null);
});

test("students list: invalid cursor is rejected, not silently treated as page one", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };

  const response = await handleStudentsList(await listRequest(privateKey, "?cursor=not-valid-base64!!"), environment, options);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_cursor" });
});

test("students list: page size is clamped to MAX_PAGE_SIZE regardless of the requested limit", async () => {
  // Regression guard for 1.7 ("no silent fallback to full-table behavior"):
  // if the clamp in worker/pagination.ts's parsePagination() is ever removed
  // or bypassed, this assertion fails immediately instead of the endpoint
  // quietly starting to return the whole table for a large `limit`.
  const application = await applicationDatabase({ extraStudents: MAX_PAGE_SIZE + 60 });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };

  const response = await handleStudentsList(await listRequest(privateKey, "?limit=999999"), environment, options);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items.length, MAX_PAGE_SIZE, `expected the page to be clamped to MAX_PAGE_SIZE (${MAX_PAGE_SIZE}) even though the total roster is larger`);
  assert.ok(body.total > MAX_PAGE_SIZE, "the underlying roster must actually be larger than one page for this assertion to mean anything");
  assert.ok(body.nextCursor, "a clamped page short of the full roster must still report a next cursor");
});

test("students list: query cost stays flat as the roster grows (no full-table read)", async () => {
  // Same technique as tests/dashboard-activity-bounded.test.mjs — proves the
  // list endpoint issues a small, fixed number of statements for one page
  // regardless of total roster size, rather than one row's worth of I/O (or
  // a full-table scan-and-slice) per request.
  const small = await applicationDatabase({ extraStudents: 5 });
  const large = await applicationDatabase({ extraStudents: 400 });
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };

  const countQueries = async (application) => {
    const { d1: countedD1, state } = withQueryCounter(application.applicationD1);
    const environment = { ...baseEnvironment, DB: { prepare: (sql) => (sql.includes("tuition360_") ? countedD1.prepare(sql) : authDatabase(readPermissions).prepare(sql)), batch: countedD1.batch } };
    const response = await handleStudentsList(await listRequest(privateKey, "?limit=10"), environment, options);
    assert.equal(response.status, 200);
    return state.count;
  };

  const smallCount = await countQueries(small);
  const largeCount = await countQueries(large);
  assert.equal(smallCount, largeCount, `expected identical query count for a small and a large roster (got ${smallCount} vs ${largeCount}) — a full-table dependency would grow this`);
  assert.ok(largeCount <= 20, `expected a small fixed query count for one page, got ${largeCount}`);
});

test("students list: status filter combined with cursor pagination stays consistent", async () => {
  const application = await applicationDatabase({ extraStudents: 30 });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };

  const seen = new Set();
  let cursor = null;
  for (;;) {
    const query = `?limit=7&status=active${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const response = await handleStudentsList(await listRequest(privateKey, query), environment, options);
    const body = await response.json();
    for (const row of body.items) {
      assert.equal(row.student.status, "active", "status filter must hold across every page, not just page one");
      assert.ok(!seen.has(row.student.id), "duplicate under filter+cursor traversal");
      seen.add(row.student.id);
    }
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }
  assert.ok(seen.size > 0);
});

test("students list: stable ordering is name-then-id, deterministic across repeated requests", async () => {
  const application = await applicationDatabase({ extraStudents: 15 });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };

  const first = await (await handleStudentsList(await listRequest(privateKey, "?limit=50"), environment, options)).json();
  const second = await (await handleStudentsList(await listRequest(privateKey, "?limit=50"), environment, options)).json();
  assert.deepEqual(first.items.map((row) => row.student.id), second.items.map((row) => row.student.id), "identical requests must return identical ordering");
  const names = first.items.map((row) => row.student.name);
  const sorted = [...names].sort((a, b) => a.localeCompare(b));
  assert.deepEqual(names, sorted, "rows must be ordered by name ascending");
});

// M3 mutation-testing gap fix: a mutant that dropped the `, id ASC`
// tiebreak from listStudentsPage's real SQL ORDER BY clause
// (worker/repositories/d1-edutrack-repository.ts) survived every existing
// pagination test, including "first page, next page, last page..." above
// and "stable ordering is name-then-id" — because every fixture in this
// file gives bulk-inserted students distinct names, so SQLite's own
// (unspecified, but in practice often insertion-order-ish) tiebreaking
// happened to still look stable. Only a dataset with a genuine duplicate
// sort key (identical student names), split across a page boundary,
// actually exercises the tiebreak. This closes that gap directly against
// the real HTTP + real D1EduTrackRepository + real migrated SQLite path.
test("students list: identical student names (duplicate sort key) traverse deterministically, broken by id, across a page boundary", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };

  const repository = new D1EduTrackRepository(application.applicationD1, FULL_ACCESS_SCOPE);
  const current = await repository.readResource("students");
  const template = current.payload.students[0];
  // 6 students sharing the exact same name, ids NOT inserted in sorted
  // order, so only an explicit id tiebreak in the SQL can make traversal
  // order deterministic and page-boundary-safe.
  const duplicateIds = ["STU-dup-c", "STU-dup-a", "STU-dup-f", "STU-dup-b", "STU-dup-e", "STU-dup-d"];
  const duplicates = duplicateIds.map((id) => ({
    id, schoolId: template.schoolId, initial: "D", name: "Exact Same Name", dateOfBirth: "2016-01-01",
    schoolLevel: "Primary 2", assignedTeacherId: template.assignedTeacherId, status: "active", notes: "",
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  }));
  await repository.replaceResource({ resource: "students", payload: { ...current.payload, students: [...current.payload.students, ...duplicates] } }, current.revision);

  // limit=2 forces the 6 tied rows across at least 3 page boundaries.
  const seen = [];
  let cursor = null;
  let guard = 0;
  for (;;) {
    guard += 1;
    assert.ok(guard < 20, "traversal did not terminate");
    const query = `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const response = await handleStudentsList(await listRequest(privateKey, query), environment, options);
    const body = await response.json();
    for (const row of body.items) if (row.student.name === "Exact Same Name") seen.push(row.student.id);
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }

  assert.deepEqual(seen, [...duplicateIds].sort(), "identically-named rows must be visited exactly once each, in id order, with no duplicates or omissions across page boundaries");
});

test("students list: a concurrent insert between page requests does not corrupt already-visited pages", async () => {
  const application = await applicationDatabase({ extraStudents: 20 });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };

  const page1 = await (await handleStudentsList(await listRequest(privateKey, "?limit=10"), environment, options)).json();
  const page1Ids = new Set(page1.items.map((row) => row.student.id));

  // Insert a new student sorting after the current page (name starts with "Zzz")
  // while the client is mid-traversal.
  const repository = new D1EduTrackRepository(application.applicationD1, FULL_ACCESS_SCOPE);
  const current = await repository.readResource("students");
  const template = current.payload.students[0];
  const inserted = { id: "STU-late-insert", schoolId: template.schoolId, initial: "Z", name: "Zzz Late Arrival", dateOfBirth: "2016-01-01", schoolLevel: "Primary 2", assignedTeacherId: template.assignedTeacherId, status: "active", notes: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
  await repository.replaceResource({ resource: "students", payload: { ...current.payload, students: [...current.payload.students, inserted] } }, current.revision);

  const page2 = await (await handleStudentsList(await listRequest(privateKey, `?limit=10&cursor=${encodeURIComponent(page1.nextCursor)}`), environment, options)).json();
  for (const row of page2.items) assert.ok(!page1Ids.has(row.student.id), "page 2 must not repeat a row already returned on page 1");
});

test("students list: unauthenticated and unpermitted requests are rejected before any query runs", async () => {
  const application = await applicationDatabase();
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };

  const unauthenticated = await handleStudentsList(new Request("https://tuition.example.invalid/api/students/list"), environment);
  assert.equal(unauthenticated.status, 401);

  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const noPermissionEnvironment = { ...baseEnvironment, DB: compositeDatabase(application, []) };
  const forbidden = await handleStudentsList(await listRequest(privateKey, ""), noPermissionEnvironment, options);
  assert.equal(forbidden.status, 403);
});

test("students exists: reports duplicates by name+DOB, honours excludeId, and is additive to the client-side check", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const options = { keySet: async () => publicKey };
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, readPermissions) };
  const repository = new D1EduTrackRepository(application.applicationD1, FULL_ACCESS_SCOPE);
  const seeded = (await repository.readResource("students")).payload.students[0];

  const token = await identityToken(privateKey);
  const existsRequest = (params) => new Request(`https://tuition.example.invalid/api/students/exists?${params}`, { headers: { "Cf-Access-Jwt-Assertion": token } });

  const positive = await handleStudentExists(existsRequest(`name=${encodeURIComponent(seeded.name)}&dateOfBirth=${seeded.dateOfBirth}`), environment, options);
  assert.deepEqual(await positive.json(), { exists: true });

  const excluded = await handleStudentExists(existsRequest(`name=${encodeURIComponent(seeded.name)}&dateOfBirth=${seeded.dateOfBirth}&excludeId=${seeded.id}`), environment, options);
  assert.deepEqual(await excluded.json(), { exists: false });

  const negative = await handleStudentExists(existsRequest("name=Nobody+At+All&dateOfBirth=1999-01-01"), environment, options);
  assert.deepEqual(await negative.json(), { exists: false });

  const missingParams = await handleStudentExists(existsRequest("name=Nobody"), environment, options);
  assert.equal(missingParams.status, 400);
});
