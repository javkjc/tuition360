import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { resolveStaffId, StaffIdentityNotLinkedError } from "../worker/integration/access-control/staff-identity.ts";

const migrations = [
  "0001_edutrack_snapshots.sql",
  "0002_tuition360_normalized.sql",
  "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql",
  "0005_t2_integrity_constraints.sql",
  "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql",
  "0008_t6_curriculum_reviews.sql",
  "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
];

async function applyMigrations(database) {
  for (const filename of migrations) {
    const sql = await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
    database.exec(sql);
  }
}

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
      return {
        ...statement([]),
        bind(...values) { return statement(values); },
        raw() { return []; },
      };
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

async function seedThroughRepository(database) {
  await applyMigrations(database);
  const repository = new D1EduTrackRepository(d1(database), FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    const envelope = extractTuition360Resource(seed, resource);
    const revision = await repository.replaceResource(envelope, 0);
    assert.equal(revision, 1, `${resource} initial revision`);
  }
  return { repository, seed };
}

function linkIdentity(database, identityUserId, staffId) {
  database.prepare(
    "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
  ).run(identityUserId, staffId, "2026-01-01T00:00:00.000Z");
}

test("a valid mapped identity resolves to its linked staff id", async () => {
  const database = new DatabaseSync(":memory:");
  await seedThroughRepository(database);
  linkIdentity(database, "IDP-tan-1", "STF-tan");
  const staffId = await resolveStaffId(d1(database), "IDP-tan-1");
  assert.equal(staffId, "STF-tan");
});

test("an unmapped identity is rejected with StaffIdentityNotLinkedError, not a downstream FK failure", async () => {
  const database = new DatabaseSync(":memory:");
  await seedThroughRepository(database);
  await assert.rejects(
    () => resolveStaffId(d1(database), "IDP-unknown"),
    (error) => error instanceof StaffIdentityNotLinkedError && error.identityUserId === "IDP-unknown",
  );
});

test("the staff identity link is exclusive: one identity per staff row and vice versa", async () => {
  const database = new DatabaseSync(":memory:");
  await seedThroughRepository(database);
  linkIdentity(database, "IDP-tan-1", "STF-tan");
  assert.throws(
    () => database.prepare(
      "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
    ).run("IDP-tan-1", "STF-lim", "2026-01-02T00:00:00.000Z"),
    /UNIQUE/,
  );
  assert.throws(
    () => database.prepare(
      "INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)",
    ).run("IDP-tan-2", "STF-tan", "2026-01-02T00:00:00.000Z"),
    /UNIQUE/,
  );
});

test("a write attributed via the resolved staff id produces the same activityRecords/assignedByStaffId behaviour as passing the id directly", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository } = await seedThroughRepository(database);
  linkIdentity(database, "IDP-tan-1", "STF-tan");

  const resolvedStaffId = await resolveStaffId(d1(database), "IDP-tan-1");
  assert.equal(resolvedStaffId, "STF-tan");

  const local = new EduTrackRepository(new MemoryStorageAdapter(await repository.load()));
  const newScreeningId = new EduTrackService(local, resolvedStaffId).startScreening("STU-0001");

  const snapshot = local.getSnapshot();
  const activity = snapshot.activityRecords.find(
    (record) => record.type === "screening_started" && record.entityId === newScreeningId,
  );
  assert.ok(activity, "expected a screening_started activity record");
  // Same field, same value a caller would get today by passing "STF-tan" straight through —
  // the only thing that changed is that the id now comes from resolveStaffId, not the raw
  // identity-provider id.
  assert.equal(activity.actorStaffId, "STF-tan");
});
