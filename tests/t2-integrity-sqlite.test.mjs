import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { validateResourceTransition } from "../worker/domain-validation.ts";
import { handleParentReport } from "../worker/parent-report.ts";

const migrations = [
  "0001_edutrack_snapshots.sql",
  "0002_tuition360_normalized.sql",
  "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql",
  "0005_t2_integrity_constraints.sql",
  "0006_t2_6_lesson_foundation.sql",
];

async function applyMigrations(database, count = migrations.length) {
  for (const filename of migrations.slice(0, count)) {
    await applyMigrationTransactionally(database, filename);
  }
}

async function applyMigration(database, filename) {
  const sql = await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8");
  for (const statement of sql.split(/;\s*(?:\n|$)/).map((item) => item.trim()).filter(Boolean)) database.exec(statement);
}

async function applyMigrationTransactionally(database, filename) {
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("BEGIN");
  try {
    await applyMigration(database, filename);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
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

async function seedThroughRepository(database, count) {
  await applyMigrations(database, count);
  const repository = new D1EduTrackRepository(d1(database), FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "reports"]) {
    const envelope = extractTuition360Resource(seed, resource);
    let revision;
    try {
      revision = await repository.replaceResource(envelope, 0);
    } catch (error) {
      throw new Error(`${resource}: ${error instanceof Error ? error.message : "unknown"}`);
    }
    assert.equal(revision, 1, `${resource} initial revision`);
  }
  return { repository, seed };
}

test("fresh migrations create enforced T1/T2 relational invariants", async () => {
  const database = new DatabaseSync(":memory:");
  await applyMigrations(database);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.throws(() => database.prepare("INSERT INTO tuition360_student_guardians (student_id, guardian_id, is_primary, created_at) VALUES (?, ?, 1, ?)").run("missing", "missing", "2026-01-01"), /FOREIGN KEY/);
  assert.throws(() => database.prepare("INSERT INTO tuition360_students (id, school_id, teacher_id, status, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run("S", "missing", "missing", "active", "{}", "2026-01-01"), /FOREIGN KEY/);
});

test("pre-correction T2 data survives the corrective migration", async () => {
  const database = new DatabaseSync(":memory:");
  await seedThroughRepository(database, 4);
  const historicalTables = [
    "tuition360_schools", "tuition360_staff_users", "tuition360_students", "tuition360_guardians",
    "tuition360_assessment_definitions", "tuition360_assessment_versions", "tuition360_rubric_definitions",
    "tuition360_rubric_versions", "tuition360_curriculum_definitions", "tuition360_curriculum_versions",
    "tuition360_assessment_sessions", "tuition360_enrolments", "tuition360_report_versions",
    "tuition360_parent_report_access", "tuition360_parent_decisions", "tuition360_student_guardians",
    "tuition360_screening_results", "tuition360_activity_records",
  ];
  const beforeCounts = new Map(historicalTables.map((table) => [table, database.prepare(`SELECT count(*) AS count FROM ${table}`).get().count]));
  const idColumn = (table) => table === "tuition360_student_guardians" ? "student_id || ':' || guardian_id AS id" : "id";
  const orderColumn = (table) => table === "tuition360_student_guardians" ? "student_id, guardian_id" : "id";
  const beforeIds = new Map(historicalTables.map((table) => [table, database.prepare(`SELECT ${idColumn(table)} FROM ${table} ORDER BY ${orderColumn(table)}`).all().map((row) => row.id)]));
  await applyMigration(database, "0005_t2_integrity_constraints.sql");
  for (const table of historicalTables) {
    assert.equal(database.prepare(`SELECT count(*) AS count FROM ${table}`).get().count, beforeCounts.get(table), `${table} row count`);
    assert.deepEqual(database.prepare(`SELECT ${idColumn(table)} FROM ${table} ORDER BY ${orderColumn(table)}`).all().map((row) => row.id), beforeIds.get(table), `${table} IDs`);
  }
  assert.equal(database.prepare("SELECT source_screening_id FROM tuition360_enrolments WHERE id = 'ENR-m-1'").get().source_screening_id, "SES-m-screening");
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_guardians WHERE student_id IS NOT NULL").get().count, 0);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.throws(() => database.prepare("INSERT INTO tuition360_student_guardians (student_id, guardian_id, is_primary, created_at) SELECT student_id, guardian_id, 1, created_at FROM tuition360_student_guardians WHERE student_id = 'STU-0003' LIMIT 1").run(), /UNIQUE/);
});

test("targeted writes preserve source-screening and curriculum history", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository } = await seedThroughRepository(database, 5);
  const beforeScreenings = await repository.readResource("screenings");
  const local = new EduTrackRepository(new MemoryStorageAdapter(await repository.load()));
  const newScreeningId = new EduTrackService(local, "STF-tan").startScreening("STU-0001");
  const nextScreenings = extractTuition360Resource(local.getSnapshot(), "screenings");
  assert.equal(await repository.replaceResource(nextScreenings, beforeScreenings.revision), beforeScreenings.revision + 1);
  assert.equal(database.prepare("SELECT source_screening_id FROM tuition360_enrolments WHERE id = 'ENR-m-1'").get().source_screening_id, "SES-m-screening");
  assert.ok(database.prepare("SELECT id FROM tuition360_assessment_sessions WHERE id = ?").get(newScreeningId));

  const beforeCurricula = await repository.readResource("curricula");
  const current = await repository.load();
  const changed = {
    ...current,
    curriculumDefinitions: current.curriculumDefinitions.map((item) => item.id === "CUR-fdp-b" ? { ...item, description: "Updated description" } : item),
  };
  const nextCurricula = extractTuition360Resource(changed, "curricula");
  assert.equal(await repository.replaceResource(nextCurricula, beforeCurricula.revision), beforeCurricula.revision + 1);
  assert.ok(database.prepare("SELECT id FROM tuition360_curriculum_versions WHERE id = 'CV-fdp-b-v2'").get());
  assert.equal(database.prepare("SELECT recommendation_curriculum_version_id FROM tuition360_report_versions WHERE id = 'RPV-m-scr-v1'").get().recommendation_curriculum_version_id, "CV-fdp-b-v2");
});

test("real migrated repository rejects direct enrolment student and version identity mutations", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository } = await seedThroughRepository(database, 5);
  const before = await repository.readResource("enrolments");
  const current = await repository.load();

  const changedStudent = {
    ...current,
    enrolments: current.enrolments.map((enrolment) => enrolment.id === "ENR-m-1" ? { ...enrolment, studentId: "STU-0001" } : enrolment),
  };
  await assert.rejects(
    repository.replaceResource(extractTuition360Resource(changedStudent, "enrolments"), before.revision),
    /Invalid Tuition360 domain transition/,
  );

  const changedVersion = {
    ...current,
    enrolments: current.enrolments.map((enrolment) => enrolment.id === "ENR-m-1" ? { ...enrolment, curriculumVersionId: "CV-acp-c-v1" } : enrolment),
  };
  await assert.rejects(
    repository.replaceResource(extractTuition360Resource(changedVersion, "enrolments"), before.revision),
    /Invalid Tuition360 domain transition/,
  );
  assert.equal((await repository.readResource("enrolments")).revision, before.revision);
  assert.equal(database.prepare("SELECT student_id, curriculum_version_id FROM tuition360_enrolments WHERE id = 'ENR-m-1'").get().student_id, "STU-0002");
  assert.equal(database.prepare("SELECT student_id, curriculum_version_id FROM tuition360_enrolments WHERE id = 'ENR-m-1'").get().curriculum_version_id, "CV-fdp-b-v2");
});

test("real SQLite constraints reject cross-student results, duplicate provenance, and conflicting primary guardians", async () => {
  const database = new DatabaseSync(":memory:");
  await seedThroughRepository(database, 5);
  assert.throws(() => database.prepare("INSERT INTO tuition360_screening_results (id, screening_session_id, student_id, criterion_id, label, weight, score, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run("wrong", "SES-m-screening", "STU-0001", "communication", "Communication", 0.25, 50, "{}", "2026-01-01"), /FOREIGN KEY/);
  assert.throws(() => database.prepare("INSERT INTO tuition360_enrolments (id, student_id, curriculum_version_id, teacher_id, status, payload, updated_at, source_screening_id) SELECT 'ENR-duplicate', student_id, curriculum_version_id, teacher_id, status, payload, updated_at, source_screening_id FROM tuition360_enrolments WHERE id = 'ENR-m-1'").run(), /UNIQUE/);
  assert.throws(() => database.prepare("UPDATE tuition360_student_guardians SET is_primary = 1 WHERE student_id = 'STU-0003' AND guardian_id = 'GRD-a'").run(), /UNIQUE/);
});

test("real SQLite status and score constraints reject invalid direct writes", async () => {
  const database = new DatabaseSync(":memory:");
  await seedThroughRepository(database, 5);
  assert.throws(() => database.prepare("UPDATE tuition360_enrolments SET status = 'invalid' WHERE id = ?").run("ENR-m-1"), /CHECK/);
  assert.throws(() => database.prepare("INSERT INTO tuition360_screening_results (id, screening_session_id, student_id, criterion_id, label, weight, score, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run("negative", "SES-m-screening", "STU-0002", "negative", "Negative", -1, 50, "{}", "2026-01-01"), /CHECK/);
  assert.throws(() => database.prepare("INSERT INTO tuition360_screening_results (id, screening_session_id, student_id, criterion_id, label, weight, score, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run("zero-weight", "SES-m-screening", "STU-0002", "zero-weight", "Zero weight", 0, 50, "{}", "2026-01-01"), /CHECK/);
  assert.throws(() => database.prepare("INSERT INTO tuition360_screening_results (id, screening_session_id, student_id, criterion_id, label, weight, score, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run("negative-score", "SES-m-screening", "STU-0002", "negative-score", "Negative", 0.25, -1, "{}", "2026-01-01"), /CHECK/);
  assert.throws(() => database.prepare("INSERT INTO tuition360_screening_results (id, screening_session_id, student_id, criterion_id, label, weight, score, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run("high-score", "SES-m-screening", "STU-0002", "high-score", "High score", 0.25, 101, "{}", "2026-01-01"), /CHECK/);
});

test("active guardian writes leave the legacy guardian student column unused", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository } = await seedThroughRepository(database, 5);
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_guardians WHERE student_id IS NOT NULL").get().count, 0);
  const local = new EduTrackRepository(new MemoryStorageAdapter(await repository.load()));
  new EduTrackService(local).updateGuardian("STU-0001", "GRD-j", { phone: "+65 0000 0099" });
  const current = await repository.readResource("students");
  await repository.replaceResource(extractTuition360Resource(local.getSnapshot(), "students"), current.revision);
  assert.equal(database.prepare("SELECT student_id FROM tuition360_guardians WHERE id = 'GRD-j'").get().student_id, null);
});

test("completed screening final-state validation rejects an incomplete result set", async () => {
  const database = buildSeedDatabase();
  const invalid = {
    ...database,
    assessmentSessions: database.assessmentSessions.map((session) => session.id === "SES-m-screening" ? { ...session, criterionResults: [], overallScore: null, tierResult: null, completedAt: null } : session),
  };
  assert.throws(() => validateResourceTransition(database, invalid, "screenings"), /Invalid Tuition360 domain transition/);
});

test("D1 batch rollback leaves business data and revision unchanged when audit fails", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository } = await seedThroughRepository(database, 5);
  const before = await repository.readResource("students");
  const current = await repository.load();
  const changed = {
    ...current,
    students: current.students.map((student) => student.id === "STU-0003" ? { ...student, notes: "should roll back" } : student),
  };
  const next = extractTuition360Resource(changed, "students");
  await assert.rejects(repository.replaceResource(next, before.revision, [d1(database).prepare("INSERT INTO table_that_does_not_exist (id) VALUES (?)").bind("audit")]), /no such table/);
  assert.equal((await repository.readResource("students")).revision, before.revision);
  assert.notEqual(database.prepare("SELECT payload FROM tuition360_students WHERE id = 'STU-0003'").get().payload, JSON.stringify(changed.students.find((student) => student.id === "STU-0003")));
});

test("0006 establishes constrained Lesson templates, sessions, and review rows", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository, seed } = await seedThroughRepository(database, 5);
  const before = seed.lessonSessions.filter((session) => session.enrolmentId === "ENR-k-2").length;
  assert.equal(await repository.replaceResource(extractTuition360Resource(seed, "lessons"), 0), 1);
  await applyMigrationTransactionally(database, "0006_t2_6_lesson_foundation.sql");
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = 'ENR-k-2'").get().count, before);
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.ok(database.prepare("SELECT sql FROM sqlite_master WHERE name = 'tuition360_lesson_sessions' AND sql LIKE '%REFERENCES tuition360_enrolments%'").get());
  assert.equal((await repository.getLessonSession("ENR-k-2-LES-01"))?.enrolmentId, "ENR-k-2");
  assert.equal((await repository.listLessonSessionsForEnrolment("ENR-k-2")).length, before);
});

test("targeted production Lesson persistence preserves history and makes start/complete retries idempotent", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository, seed } = await seedThroughRepository(database, 6);
  createAuditEventsTable(database);
  await repository.replaceResource(extractTuition360Resource(seed, "lessons"), 0);
  database.prepare("DELETE FROM tuition360_lesson_sessions WHERE enrolment_id = ?").run("ENR-k-2");

  const auditStatement = (id) => d1(database).prepare(
    `INSERT INTO audit_events
      (id, actor_user_id, actor_label, actor_email, action, category, source, outcome,
       target_type, target_id, target_label, before_state, after_state, metadata, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, "STF-lim", "Teacher", null, "LESSON_MUTATION", "APPLICATION", "tuition360", "SUCCESS", "enrolment", "ENR-k-2", null, "{}", "{}", "{}", "req-lesson", "2026-01-01T00:00:00.000Z");

  const beforeStart = await repository.loadLessonCommandSnapshot("ENR-k-2");
  const startLocal = new EduTrackRepository(new MemoryStorageAdapter(beforeStart));
  new EduTrackService(startLocal, "STF-lim").startEnrolment("ENR-k-2");
  const afterStart = startLocal.getSnapshot();
  const startedSessions = afterStart.lessonSessions.filter((lesson) => !beforeStart.lessonSessions.some((item) => item.id === lesson.id));
  const startedActivities = afterStart.activityRecords.filter((record) => !beforeStart.activityRecords.some((item) => item.id === record.id));
  const startedEnrolment = afterStart.enrolments[0];
  assert.ok(startedEnrolment);
  const startedSnapshot = structuredClone(afterStart);
  new EduTrackService(startLocal, "STF-lim").startEnrolment("ENR-k-2");
  assert.deepEqual(startLocal.getSnapshot(), startedSnapshot);
  const started = await repository.persistLessonMutation({
    enrolment: startedEnrolment,
    lessonSessions: startedSessions,
    reviews: [],
    activityRecords: startedActivities,
    expectedLessonRevision: 1,
    expectedEnrolmentRevision: 1,
  }, [auditStatement("audit-start")]);
  assert.equal(started?.get("lessons"), 2);
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = 'ENR-k-2'").get().count, 16);

  const repeatedStart = await repository.persistLessonMutation({
    enrolment: null,
    lessonSessions: [],
    reviews: [],
    activityRecords: [],
    expectedLessonRevision: 2,
    expectedEnrolmentRevision: 2,
  }, [auditStatement("audit-start-repeat")]);
  assert.equal(repeatedStart?.get("lessons"), 2);
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events").get().count, 1);

  const beforeComplete = await repository.loadLessonCommandSnapshot("ENR-k-2");
  const currentLesson = beforeComplete.lessonSessions.find((lesson) => lesson.status === "current");
  assert.ok(currentLesson);
  const completeLocal = new EduTrackRepository(new MemoryStorageAdapter(beforeComplete));
  new EduTrackService(completeLocal, "STF-lim").completeLesson(currentLesson.id, {
    activitiesConducted: ["Delivered"],
    teacherObservations: "Recorded",
    resultSummary: "Complete",
    issueTakeHome: false,
  });
  const afterComplete = completeLocal.getSnapshot();
  const completedSessions = afterComplete.lessonSessions.filter((lesson) => JSON.stringify(beforeComplete.lessonSessions.find((item) => item.id === lesson.id)) !== JSON.stringify(lesson));
  const completedActivities = afterComplete.activityRecords.filter((record) => !beforeComplete.activityRecords.some((item) => item.id === record.id));
  const completed = await repository.persistLessonMutation({
    enrolment: null,
    lessonSessions: completedSessions,
    reviews: [],
    activityRecords: completedActivities,
    expectedLessonRevision: 2,
    expectedEnrolmentRevision: 2,
  }, [auditStatement("audit-complete")]);
  assert.equal(completed?.get("lessons"), 3);
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = 'ENR-k-2'").get().count, 16);
  assert.equal(database.prepare("SELECT status FROM tuition360_lesson_sessions WHERE id = ?").get(currentLesson.id).status, "completed");

  const repeatedComplete = await repository.persistLessonMutation({
    enrolment: null,
    lessonSessions: [],
    reviews: [],
    activityRecords: [],
    expectedLessonRevision: 3,
    expectedEnrolmentRevision: 2,
  }, [auditStatement("audit-complete-repeat")]);
  assert.equal(repeatedComplete?.get("lessons"), 3);
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events").get().count, 2);
  assert.equal(database.prepare("SELECT count(*) AS count FROM tuition360_lesson_sessions WHERE enrolment_id = 'ENR-j-2'").get().count, 12);
});

test("targeted production Lesson progress persists its audit activity and remains readable", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository, seed } = await seedThroughRepository(database, 6);
  createAuditEventsTable(database);
  await repository.replaceResource(extractTuition360Resource(seed, "lessons"), 0);
  const before = await repository.loadLessonCommandSnapshot("ENR-j-2");
  const currentLesson = before.lessonSessions.find((lesson) => lesson.status === "current");
  assert.ok(currentLesson);
  const local = new EduTrackRepository(new MemoryStorageAdapter(before));
  new EduTrackService(local, "STF-tan").saveLessonProgress(currentLesson.id, {
    activitiesConducted: ["Guided matching activity"],
    teacherObservations: "A real progress save.",
    resultSummary: "On track",
  });
  const after = local.getSnapshot();
  const changedLesson = after.lessonSessions.find((lesson) => lesson.id === currentLesson.id);
  const changedActivity = after.activityRecords.find((record) => record.type === "lesson_updated" && record.entityId === currentLesson.id);
  assert.ok(changedLesson);
  assert.ok(changedActivity);
  const auditStatement = d1(database).prepare(
    `INSERT INTO audit_events
      (id, actor_user_id, actor_label, actor_email, action, category, source, outcome,
       target_type, target_id, target_label, before_state, after_state, metadata, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind("audit-progress", "STF-tan", "Teacher", null, "LESSON_UPDATED", "APPLICATION", "tuition360", "SUCCESS", "lesson_session", currentLesson.id, null, "{}", "{}", "{}", "req-progress", "2026-01-01T00:00:00.000Z");
  const next = await repository.persistLessonMutation({
    enrolment: null,
    lessonSessions: [changedLesson],
    reviews: [],
    activityRecords: [changedActivity],
    expectedLessonRevision: 1,
    expectedEnrolmentRevision: 1,
  }, [auditStatement]);
  assert.equal(next?.get("lessons"), 2);
  const reloaded = await repository.loadLessonCommandSnapshot("ENR-j-2");
  assert.equal(reloaded.lessonSessions.find((lesson) => lesson.id === currentLesson.id)?.teacherObservations, "A real progress save.");
  assert.equal(reloaded.activityRecords.find((record) => record.id === changedActivity.id)?.type, "lesson_updated");
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events WHERE action = 'LESSON_UPDATED'").get().count, 1);
});

test("real Lesson persistence rejects stale revisions and cross-enrolment session swaps", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository, seed } = await seedThroughRepository(database, 6);
  createAuditEventsTable(database);
  await repository.replaceResource(extractTuition360Resource(seed, "lessons"), 0);
  const original = await repository.getLessonSession("ENR-j-2-LES-07");
  assert.ok(original);
  const auditStatement = d1(database).prepare(
    `INSERT INTO audit_events
      (id, actor_user_id, actor_label, actor_email, action, category, source, outcome,
       target_type, target_id, target_label, before_state, after_state, metadata, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind("audit-swap", "STF-tan", "Teacher", null, "LESSON_UPDATED", "APPLICATION", "tuition360", "SUCCESS", "lesson_session", original.id, null, "{}", "{}", "{}", "req-swap", "2026-01-01T00:00:00.000Z");
  assert.equal(await repository.persistLessonMutation({
    enrolment: null,
    lessonSessions: [original],
    reviews: [],
    activityRecords: [],
    expectedLessonRevision: 0,
    expectedEnrolmentRevision: 1,
  }, [auditStatement]), null);

  const swapped = {
    ...original,
    enrolmentId: "ENR-k-2",
    studentId: "STU-0004",
    lessonTemplateId: "CV-acp-c-v1-TPL-07",
  };
  await assert.rejects(repository.persistLessonMutation({
    enrolment: null,
    lessonSessions: [swapped],
    reviews: [],
    activityRecords: [],
    expectedLessonRevision: 1,
    expectedEnrolmentRevision: 1,
  }, [auditStatement]), /Invalid Tuition360 domain transition/);
  const after = await repository.getLessonSession(original.id);
  assert.equal(after?.enrolmentId, "ENR-j-2");
  assert.equal(after?.studentId, "STU-0001");
  await assert.rejects(repository.persistLessonMutation({
    enrolment: null,
    lessonSessions: [{ ...original, enrolmentId: "ENR-k-2", studentId: "STU-0004", lessonTemplateId: "CV-fcp-a-v3-TPL-07" }],
    reviews: [],
    activityRecords: [],
    expectedLessonRevision: 1,
    expectedEnrolmentRevision: 1,
  }, [auditStatement]), /Invalid Tuition360 domain transition/);
});

test("real Lesson persistence rejects an upcoming session promoted directly to completed", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository, seed } = await seedThroughRepository(database, 6);
  createAuditEventsTable(database);
  assert.equal(await repository.replaceResource(extractTuition360Resource(seed, "lessons"), 0), 1);
  const upcoming = await repository.getLessonSession("ENR-j-2-LES-08");
  assert.ok(upcoming);
  assert.equal(upcoming.status, "upcoming");
  const auditStatement = d1(database).prepare(
    `INSERT INTO audit_events
      (id, actor_user_id, actor_label, actor_email, action, category, source, outcome,
       target_type, target_id, target_label, before_state, after_state, metadata, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind("audit-illegal-transition", "STF-tan", "Teacher", null, "LESSON_COMPLETED", "APPLICATION", "tuition360", "SUCCESS", "lesson_session", upcoming.id, null, "{}", "{}", "{}", "req-illegal-transition", "2026-01-01T00:00:00.000Z");

  await assert.rejects(repository.persistLessonMutation({
    enrolment: null,
    lessonSessions: [{ ...upcoming, status: "completed", conductedAt: "2026-01-01T00:00:00.000Z" }],
    reviews: [],
    activityRecords: [],
    expectedLessonRevision: 1,
    expectedEnrolmentRevision: 1,
  }, [auditStatement]), /Invalid Tuition360 domain transition/);
  assert.equal((await repository.getLessonSession(upcoming.id))?.status, "upcoming");
});

test("0005 rejects orphaned legacy rows before any table replacement and can be retried", async () => {
  const database = new DatabaseSync(":memory:");
  await applyMigrations(database, 4);
  database.exec("PRAGMA foreign_keys = OFF");
  database.prepare("INSERT INTO tuition360_student_guardians (student_id, guardian_id, is_primary, created_at) VALUES (?, ?, 0, ?)").run("missing-student", "missing-guardian", "2026-01-01");
  database.exec("PRAGMA foreign_keys = ON");
  await assert.rejects(() => applyMigrationTransactionally(database, "0005_t2_integrity_constraints.sql"), /NOT NULL|constraint/i);
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_students'").get());
  assert.equal(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_students_legacy'").get(), undefined);
  database.prepare("DELETE FROM tuition360_student_guardians WHERE student_id = ?").run("missing-student");
  await applyMigrationTransactionally(database, "0005_t2_integrity_constraints.sql");
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
});

test("0005 rejects an orphaned legacy guardian relationship before conversion", async () => {
  const database = new DatabaseSync(":memory:");
  await seedThroughRepository(database, 4);
  database.exec("PRAGMA foreign_keys = OFF");
  database.prepare("UPDATE tuition360_guardians SET student_id = ? WHERE id = ?").run("missing-student", "GRD-m");
  database.exec("PRAGMA foreign_keys = ON");
  await assert.rejects(() => applyMigrationTransactionally(database, "0005_t2_integrity_constraints.sql"), /NOT NULL|constraint/i);
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_guardians'").get());
  assert.equal(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_guardians_legacy'").get(), undefined);
});

test("0005 copy constraint failures are surfaced and transaction rollback leaves the legacy schema intact", async () => {
  const database = new DatabaseSync(":memory:");
  await seedThroughRepository(database, 4);
  database.prepare("UPDATE tuition360_guardians SET status = ? WHERE id = ?").run("invalid", "GRD-m");
  await assert.rejects(() => applyMigrationTransactionally(database, "0005_t2_integrity_constraints.sql"), /CHECK/);
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_guardians'").get());
  assert.equal(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_guardians_legacy'").get(), undefined);
  database.prepare("UPDATE tuition360_guardians SET status = ? WHERE id = ?").run("active", "GRD-m");
  await applyMigrationTransactionally(database, "0005_t2_integrity_constraints.sql");
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
});

test("corrupt persisted JSON is surfaced with a safe integrity error", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository } = await seedThroughRepository(database, 5);
  database.prepare("UPDATE tuition360_students SET payload = ? WHERE id = ?").run("not-json", "STU-0001");
  await assert.rejects(repository.readResource("students"), (error) => {
    assert.equal(error.name, "D1PayloadIntegrityError");
    assert.match(error.message, /persisted payload is invalid/);
    assert.doesNotMatch(error.message, /not-json|STU-0001/);
    return true;
  });

  const mismatchedDatabase = new DatabaseSync(":memory:");
  const { repository: mismatchedRepository } = await seedThroughRepository(mismatchedDatabase, 5);
  mismatchedDatabase.prepare("UPDATE tuition360_students SET payload = ? WHERE id = ?").run(JSON.stringify({ id: "STU-other" }), "STU-0001");
  await assert.rejects(mismatchedRepository.readResource("students"), (error) => error.name === "D1PayloadIntegrityError");
});

test("0006 surfaces a copy constraint failure and recovery does not require accepting a partial schema", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository, seed } = await seedThroughRepository(database, 5);
  await repository.replaceResource(extractTuition360Resource(seed, "lessons"), 0);
  database.prepare(
    "INSERT INTO tuition360_lesson_sessions (id, enrolment_id, student_id, lesson_template_id, status, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run("bad-lesson", "ENR-k-2", "STU-0004", "LT-CV-acp-c-v1-01", "not-a-status", JSON.stringify({ id: "bad-lesson", enrolmentId: "ENR-k-2", studentId: "STU-0004", lessonTemplateId: "LT-CV-acp-c-v1-01", lessonOrder: 99, status: "not-a-status", scheduledDate: null, conductedAt: null, plannedActivitiesSnapshot: [], activitiesConducted: [], teacherObservations: "", resultSummary: null, takeHome: null }), "2026-01-01");
  await assert.rejects(() => applyMigrationTransactionally(database, "0006_t2_6_lesson_foundation.sql"), /constraint/i);
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_lesson_sessions'").get());
  assert.equal(database.prepare("SELECT name FROM sqlite_master WHERE name = 'tuition360_lesson_sessions_legacy'").get(), undefined);
  database.prepare("DELETE FROM tuition360_lesson_sessions WHERE id = ?").run("bad-lesson");
  await applyMigrationTransactionally(database, "0006_t2_6_lesson_foundation.sql");
  assert.equal(database.prepare("PRAGMA foreign_key_check").all().length, 0);
});

function createAuditEventsTable(database) {
  database.exec([
    "CREATE TABLE audit_events (",
    "id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT,",
    "action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL,",
    "target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT,",
    "metadata TEXT, request_id TEXT, created_at TEXT NOT NULL",
    ")",
  ].join("\n"));
}

test("real parent decisions are exact, audited, idempotent, and reject stale or revoked shares", async () => {
  const database = new DatabaseSync(":memory:");
  const { repository } = await seedThroughRepository(database, 5);
  createAuditEventsTable(database);
  database.prepare("UPDATE tuition360_parent_report_access SET token_hash = ? WHERE id = ?").run(createHash("sha256").update("share-token-m-scr").digest("hex"), "SHR-m-scr");
  const decisionRequest = () => new Request("https://tuition.example.invalid/api/parent/report/share-token-m-scr", {
    method: "POST",
    headers: { Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ decision: "accepted" }),
  });
  const first = await handleParentReport(decisionRequest(), d1(database));
  assert.equal(first.status, 200);
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events WHERE action = 'PARENT_DECISION_RECORDED'").get().count, 1);
  const audit = database.prepare("SELECT target_type, target_id, before_state, after_state, metadata FROM audit_events WHERE action = 'PARENT_DECISION_RECORDED'").get();
  assert.equal(audit.target_type, "report_version");
  assert.equal(audit.target_id, "RPV-m-scr-v1");
  assert.match(audit.after_state, /accepted/);
  assert.match(audit.metadata, /SES-m-screening/);
  assert.doesNotMatch(audit.metadata, /share-token-m-scr/);
  const second = await handleParentReport(decisionRequest(), d1(database));
  assert.equal(second.status, 200);
  assert.equal(database.prepare("SELECT count(*) AS count FROM audit_events WHERE action = 'PARENT_DECISION_RECORDED'").get().count, 1);
  assert.equal((await repository.load()).enrolments.find((item) => item.id === "ENR-m-1")?.status, "parent_accepted");

  const staleDatabase = new DatabaseSync(":memory:");
  await seedThroughRepository(staleDatabase, 5);
  createAuditEventsTable(staleDatabase);
  staleDatabase.prepare("UPDATE tuition360_parent_report_access SET token_hash = ? WHERE id = ?").run(createHash("sha256").update("share-token-m-scr").digest("hex"), "SHR-m-scr");
  staleDatabase.prepare("UPDATE tuition360_report_versions SET status = 'superseded', payload = json_set(payload, '$.status', 'superseded') WHERE id = ?").run("RPV-m-scr-v1");
  const stale = await handleParentReport(decisionRequest(), d1(staleDatabase));
  assert.equal(stale.status, 404);

  const revokedDatabase = new DatabaseSync(":memory:");
  await seedThroughRepository(revokedDatabase, 5);
  createAuditEventsTable(revokedDatabase);
  revokedDatabase.prepare("UPDATE tuition360_parent_report_access SET token_hash = ? WHERE id = ?").run(createHash("sha256").update("share-token-m-scr").digest("hex"), "SHR-m-scr");
  revokedDatabase.prepare("UPDATE tuition360_parent_report_access SET status = 'revoked', payload = json_set(payload, '$.status', 'revoked') WHERE id = ?").run("SHR-m-scr");
  const revoked = await handleParentReport(decisionRequest(), d1(revokedDatabase));
  assert.equal(revoked.status, 404);
});
