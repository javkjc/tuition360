// S2 performance regression test: GET /api/dashboard must not read/serialize
// the entire (forever-growing) activity_records table. See the S2 report and
// worker/repositories/d1-edutrack-repository.ts's loadDashboardActivity() /
// DASHBOARD_ACTIVITY_LIMIT for the finding this guards against — before this
// fix, readResource("dashboard") loaded every activity record ever created,
// unbounded, on every dashboard load.
//
// Real migrated SQLite + real D1EduTrackRepository write path + real HTTP
// route handler (handleResourceRequest), same pattern as
// tests/d1-repository.test.mjs and tests/t11-golden-journey.test.mjs.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";

const migrations = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
  "0013_take_home_notes.sql", "0014_q4_query_indexes.sql", "0015_dashboard_activity_index.sql",
];

function d1(database) {
  return {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() {
          const result = database.prepare(sql).run(...values);
          return { success: true, meta: { changes: Number(result.changes ?? 0) } };
        },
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

// Exercised at the D1EduTrackRepository level, same as
// tests/t2-integrity-sqlite.test.mjs and tests/d1-repository.test.mjs — this
// is the exact call resource-api.ts's handleResourceRequest makes for
// GET /api/dashboard (repository.readResource("dashboard")); the HTTP-level
// route wiring above it is already covered by tests/t11-golden-journey.test.mjs
// and friends, so this test isolates the read-bound behaviour itself.
test("GET /api/dashboard is bounded and does not scale with total activity history", async () => {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrations) {
    database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  }
  const applicationD1 = d1(database);
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }

  // Well beyond DASHBOARD_ACTIVITY_LIMIT (300) so a regression back to
  // "load everything" would show up immediately in both count and query cost.
  const recordCount = 900;
  const activityRecords = Array.from({ length: recordCount }, (_, i) => ({
    id: `ACT-bulk-${String(i).padStart(4, "0")}`,
    type: "student_updated",
    studentId: null,
    entityType: null,
    entityId: null,
    actorStaffId: null,
    occurredAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
    summary: `Synthetic activity ${i}`,
    tone: "blue",
  }));
  const revision = await repository.replaceResource({ resource: "dashboard", payload: { activityRecords } }, 0);
  assert.equal(revision, 1);

  const { d1: countedD1 } = withQueryCounter(applicationD1);
  const countedRepository = new D1EduTrackRepository(countedD1, FULL_ACCESS_SCOPE);

  const bounded = await countedRepository.readResource("dashboard");
  assert.equal(bounded.payload.activityRecords.length, 300, "dashboard read must be capped at DASHBOARD_ACTIVITY_LIMIT even when far more rows exist");

  // Must be the most recent records (recency-ordered), not an arbitrary slice.
  const returnedIds = new Set(bounded.payload.activityRecords.map((record) => record.id));
  for (let i = recordCount - 300; i < recordCount; i += 1) {
    assert.ok(returnedIds.has(`ACT-bulk-${String(i).padStart(4, "0")}`), `expected the most recent record ${i} to be present`);
  }
  for (let i = 0; i < recordCount - 300; i += 1) {
    assert.ok(!returnedIds.has(`ACT-bulk-${String(i).padStart(4, "0")}`), `expected the oldest record ${i} to have been dropped by the bound`);
  }

  // Query count for the dashboard read itself must stay flat (a small, fixed
  // number of statements), not one row's worth of I/O per activity record —
  // this is the N+1-shaped regression this test is really guarding against.
  const { d1: freshCountedD1, state: counter } = withQueryCounter(applicationD1);
  const freshCountedRepository = new D1EduTrackRepository(freshCountedD1, FULL_ACCESS_SCOPE);
  await freshCountedRepository.readResource("dashboard");
  assert.ok(counter.count <= 3, `expected a small fixed query count for the dashboard read, got ${counter.count}`);
});
