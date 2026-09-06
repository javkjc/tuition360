import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";

const tables = new Map();
const revisions = new Map();

function tableFor(sql) {
  return sql.match(/tuition360_[a-z_]+/)?.[0] ?? "";
}

const database = {
  prepare(sql) {
    return {
      bind(...values) {
        return {
          async all() {
            if (sql.includes("FROM tuition360_resource_revisions")) return { results: [...revisions].map(([resource_key, revision]) => ({ resource_key, revision })) };
            if (sql.includes("SELECT id, token_hash")) return { results: [] };
            const rows = tables.get(tableFor(sql)) ?? new Map();
            return { results: [...rows.values()] };
          },
          async first() {
            if (sql.includes("FROM tuition360_resource_revisions")) {
              const revision = revisions.get(values[0]);
              return revision === undefined ? null : { revision };
            }
            if (sql.includes("FROM tuition360_parent_report_access")) {
              const rows = tables.get("tuition360_parent_report_access") ?? new Map();
              const row = [...rows.values()].find((candidate) => candidate.token_hash === values[0]);
              return row ? {
                report_version_id: row.report_version_id,
                student_id: row.student_id,
                guardian_id: row.guardian_id,
                expires_at: row.expires_at,
                status: row.status,
              } : null;
            }
            if (sql.includes("SELECT id FROM tuition360_enrolments")) {
              const rows = tables.get("tuition360_enrolments") ?? new Map();
              const row = [...rows.values()].find((candidate) => candidate.source_screening_id === values[0] && candidate.student_id === values[1] && candidate.curriculum_version_id === values[2] && candidate.status === "recommended");
              return row ? { id: row.id } : null;
            }
            if (sql.includes("SELECT id, payload FROM tuition360_")) {
              const table = tableFor(sql);
              const rows = tables.get(table) ?? new Map();
              if (sql.includes("tuition360_parent_decisions")) {
                const decision = [...rows.values()].find((candidate) => candidate.report_version_id === values[0] && candidate.student_id === values[1] && candidate.guardian_id === values[2]);
                return decision ?? null;
              }
              const row = rows.get(values[0]);
              if (!row) return null;
              if (sql.includes("tuition360_report_versions") || sql.includes("tuition360_guardians")) {
                if (values[1] !== row.student_id) return null;
              }
              return row;
            }
            return null;
          },
          async run() {
            const table = tableFor(sql);
            if (sql.startsWith("DELETE FROM")) {
              tables.set(table, new Map());
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("SELECT NULL, NULL, NULL")) return { success: true, meta: { changes: 0 } };
            if (sql.includes("INSERT INTO tuition360_resource_revisions")) {
              revisions.set(values[0], values[1]);
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("INSERT INTO tuition360_student_guardians") || sql.includes("INSERT INTO tuition360_screening_results")) {
              if (sql.includes("INSERT INTO tuition360_student_guardians")) {
                const rows = tables.get("tuition360_student_guardians") ?? new Map();
                rows.set(`${values[0]}:${values[1]}`, { student_id: values[0], guardian_id: values[1], is_primary: values[2], created_at: values[3] });
                tables.set("tuition360_student_guardians", rows);
              }
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.startsWith("UPDATE tuition360_parent_report_access")) {
              const rows = tables.get("tuition360_parent_report_access") ?? new Map();
              const row = [...rows.values()].find((candidate) => candidate.token_hash === values[1]);
              if (row) {
                row.status = "viewed";
                row.payload = JSON.stringify({ ...JSON.parse(row.payload), status: "viewed" });
              }
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("UPDATE tuition360_enrolments")) {
              const enrolments = tables.get("tuition360_enrolments") ?? new Map();
              const versions = tables.get("tuition360_curriculum_versions") ?? new Map();
              const exactSourceId = sql.includes("source_screening_id = ?") ? values[1] : null;
              const exactVersionId = sql.includes("source_screening_id = ?") ? values[3] : sql.includes("AND curriculum_version_id = ?") ? values[2] : null;
              const definitionId = exactVersionId === null ? values[2] : null;
              let changes = 0;
              for (const row of enrolments.values()) {
                if (row.student_id !== (exactSourceId === null ? values[1] : values[2]) || row.status !== "recommended") continue;
                if (exactSourceId !== null && (row.source_screening_id ?? JSON.parse(row.payload).sourceScreeningId) !== exactSourceId) continue;
                if (exactVersionId !== null && row.curriculum_version_id !== exactVersionId) continue;
                const version = versions.get(row.curriculum_version_id);
                if (exactVersionId === null && version?.definition_id !== definitionId) continue;
                row.status = "parent_accepted";
                row.payload = JSON.stringify({ ...JSON.parse(row.payload), status: "parent_accepted" });
                row.source_screening_id = row.source_screening_id ?? JSON.parse(row.payload).sourceScreeningId;
                changes += 1;
              }
              return { success: true, meta: { changes } };
            }
            if (sql.startsWith("INSERT INTO tuition360_")) {
              const rows = tables.get(table) ?? new Map();
              const payload = values[20];
              const entity = JSON.parse(payload);
              rows.set(values[0], {
                payload,
                token_hash: values[18],
                report_version_id: values[11] ?? entity.reportVersionId,
                student_id: values[2] ?? entity.studentId,
                guardian_id: values[3] ?? entity.guardianId,
                status: values[15] ?? entity.status,
                expires_at: values[19] ?? entity.expiresAt,
                curriculum_version_id: values[6] ?? entity.curriculumVersionId,
                definition_id: values[5] ?? entity.definitionId,
                source_screening_id: values[22] ?? entity.sourceScreeningId,
                id: values[0],
              });
              tables.set(table, rows);
            }
            return { success: true, meta: { changes: 1 } };
          },
        };
      },
      async run() {
        return this.bind().run();
      },
      async all() {
        return this.bind().all();
      },
    };
  },
  async batch(statements) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  },
};

test("normalized D1 repository round-trips student relationships and pinned domain records", async () => {
  const seed = buildSeedDatabase();
  const repository = new D1EduTrackRepository(database, FULL_ACCESS_SCOPE);
  await repository.replaceResource(extractTuition360Resource(seed, "students"), 0);
  await repository.replaceResource(extractTuition360Resource(seed, "curricula"), 0);
  await repository.replaceResource(extractTuition360Resource(seed, "screenings"), 0);
  await repository.replaceResource(extractTuition360Resource(seed, "enrolments"), 0);
  await repository.replaceResource(extractTuition360Resource(seed, "reports"), 0);
  const parentShare = tables.get("tuition360_parent_report_access").get("SHR-m-scr");
  parentShare.token_hash = createHash("sha256").update("share-token-m-scr").digest("hex");
  const loaded = await repository.load();
  assert.equal(loaded.students.length, seed.students.length);
  assert.equal(loaded.studentGuardians.length, seed.studentGuardians.length);
  assert.equal(loaded.studentGuardians.find((item) => item.studentId === "STU-0001" && item.isPrimary)?.guardianId, "GRD-j");
  assert.equal(loaded.guardians[0].studentId, loaded.students[0].id);
  assert.equal(loaded.enrolments.find((item) => item.id === "ENR-m-1").curriculumVersionId, "CV-fdp-b-v2");
  assert.equal(loaded.assessmentSessions.find((item) => item.id === "SES-j-screening").rubricVersionId, "RUB-placement-v1");
  assert.deepEqual(loaded.reportVersions.find((item) => item.id === "RPV-j-scr-v1").criterionBreakdown, seed.reportVersions.find((item) => item.id === "RPV-j-scr-v1").criterionBreakdown);

  const parentDecision = await repository.recordParentDecision("share-token-m-scr", "accepted");
  assert.equal(parentDecision?.decision?.decision, "accepted");
  assert.equal((await repository.readResource("reports")).revision, 2);
  assert.equal((await repository.readResource("enrolments")).revision, 2);
  assert.equal((await repository.load()).enrolments.find((item) => item.id === "ENR-m-1").status, "parent_accepted");
});

test("resource revisions reject stale writes", async () => {
  const seed = buildSeedDatabase();
  const repository = new D1EduTrackRepository(database, FULL_ACCESS_SCOPE);
  const result = await repository.replaceResource(extractTuition360Resource(seed, "students"), 0);
  assert.equal(result, null);
});

test("normalized repository persists a screening completion across related resources", async () => {
  const repository = new D1EduTrackRepository(database, FULL_ACCESS_SCOPE);
  const localRepository = new EduTrackRepository(new MemoryStorageAdapter(await repository.load()));
  const service = new EduTrackService(localRepository);
  const sessionId = service.startScreening("STU-0003", "STF-tan", "SES-t2-d1");
  service.completeScreening(sessionId, ["80", "80", "80", "80"], "D1 completion.");
  const resources = ["screenings", "students", "enrolments", "reports"];
  const writes = [];
  for (const resource of resources) {
    const current = await repository.readResource(resource);
    writes.push({ envelope: extractTuition360Resource(localRepository.getSnapshot(), resource), expectedRevision: current.revision });
  }
  const revisions = await repository.replaceResources(writes);
  assert.equal(revisions?.get("screenings"), writes[0].expectedRevision + 1);
  const loaded = await repository.load();
  assert.equal(loaded.assessmentSessions.find((session) => session.id === sessionId).recommendationCurriculumVersionId, "CV-acp-c-v1");
  assert.equal(loaded.enrolments.find((enrolment) => enrolment.sourceScreeningId === sessionId).curriculumVersionId, "CV-acp-c-v1");
  assert.equal(loaded.reportVersions.find((report) => report.sessionId === sessionId).recommendationCurriculumVersionId, "CV-acp-c-v1");
});

test("normalized D1 repository rejects cross-student references and report snapshot edits", async () => {
  const seed = buildSeedDatabase();
  const repository = new D1EduTrackRepository(database, FULL_ACCESS_SCOPE);
  const enrolments = await repository.readResource("enrolments");
  const tamperedEnrolments = structuredClone(seed);
  tamperedEnrolments.enrolments.find((item) => item.id === "ENR-m-1").curriculumVersionId = "CV-fcp-b-v2";
  await assert.rejects(
    repository.replaceResource(extractTuition360Resource(tamperedEnrolments, "enrolments"), enrolments.revision),
    /Invalid Tuition360 domain transition/,
  );

  const reports = await repository.readResource("reports");
  const tamperedReports = structuredClone(seed);
  tamperedReports.reportVersions.find((item) => item.id === "RPV-j-scr-v1").criterionBreakdown = [];
  await assert.rejects(
    repository.replaceResource(extractTuition360Resource(tamperedReports, "reports"), reports.revision),
    /Invalid Tuition360 domain transition/,
  );

  const screenings = await repository.readResource("screenings");
  const tamperedScreenings = structuredClone(seed);
  tamperedScreenings.assessmentSessions.find((item) => item.id === "SES-j-screening").criterionResults[0].score = 1;
  await assert.rejects(
    repository.replaceResource(extractTuition360Resource(tamperedScreenings, "screenings"), screenings.revision),
    /Invalid Tuition360 domain transition/,
  );
});

test("normalized D1 repository rejects direct enrolment student and version mutations", async () => {
  const seed = buildSeedDatabase();
  const repository = new D1EduTrackRepository(database, FULL_ACCESS_SCOPE);
  const enrolments = await repository.readResource("enrolments");
  const studentMutation = structuredClone(seed);
  studentMutation.enrolments.find((item) => item.id === "ENR-m-1").studentId = "STU-0001";
  await assert.rejects(
    repository.replaceResource(extractTuition360Resource(studentMutation, "enrolments"), enrolments.revision),
    /Invalid Tuition360 domain transition/,
  );
  const versionMutation = structuredClone(seed);
  versionMutation.enrolments.find((item) => item.id === "ENR-m-1").curriculumVersionId = "CV-fcp-a-v3";
  await assert.rejects(
    repository.replaceResource(extractTuition360Resource(versionMutation, "enrolments"), enrolments.revision),
    /Invalid Tuition360 domain transition/,
  );
});
