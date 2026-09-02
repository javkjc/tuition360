import {
  extractTuition360Resource,
  mergeTuition360Resource,
  type Tuition360Resource,
  type Tuition360ResourceEnvelope,
  type Tuition360ResourceResponse,
} from "../../app/data/api-contract";
import { emptyDatabase, isEduTrackDatabase, type EduTrackDatabase } from "../../app/data/storage";
import { validateResourceTransition } from "../domain-validation";

type DomainEntity = Readonly<{ readonly id: string }>;
type SqlValue = string | number | null;
type CollectionKey = keyof EduTrackDatabase;
export type Tuition360D1Statement = ReturnType<D1Database["prepare"]>;
type D1Statement = Tuition360D1Statement;

export type Tuition360D1ResourceWrite = Readonly<{
  readonly envelope: Tuition360ResourceEnvelope;
  readonly expectedRevision: number;
}>;

const COLLECTION_TABLES = {
  schools: "tuition360_schools",
  staffUsers: "tuition360_staff_users",
  students: "tuition360_students",
  guardians: "tuition360_guardians",
  studentGuardians: "tuition360_student_guardians",
  assessmentDefinitions: "tuition360_assessment_definitions",
  assessmentVersions: "tuition360_assessment_versions",
  rubricDefinitions: "tuition360_rubric_definitions",
  rubricVersions: "tuition360_rubric_versions",
  curriculumDefinitions: "tuition360_curriculum_definitions",
  curriculumVersions: "tuition360_curriculum_versions",
  lessonTemplates: "tuition360_lesson_templates",
  enrolments: "tuition360_enrolments",
  lessonSessions: "tuition360_lesson_sessions",
  assessmentSessions: "tuition360_assessment_sessions",
  reviews: "tuition360_reviews",
  reportVersions: "tuition360_report_versions",
  reportShares: "tuition360_parent_report_access",
  parentDecisions: "tuition360_parent_decisions",
  activityRecords: "tuition360_activity_records",
} as const satisfies Readonly<Record<CollectionKey, string>>;

const RESOURCE_REVISION_TABLE = "tuition360_resource_revisions";

type StoredRow = Readonly<{ readonly payload: string }>;
type RevisionRow = Readonly<{ readonly revision: number }>;
type TokenHashRow = Readonly<{ readonly id: string; readonly token_hash: string | null }>;
type ParentShareRow = Readonly<{
  readonly report_version_id: string;
  readonly student_id: string;
  readonly guardian_id: string;
  readonly expires_at: string | null;
  readonly status: string;
}>;
type StudentGuardianRow = Readonly<{
  readonly student_id: string;
  readonly guardian_id: string;
  readonly is_primary: number | boolean;
  readonly created_at: string;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(entity: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = Object.fromEntries(Object.entries(entity))[key];
  return typeof value === "string" ? value : null;
}

function numberField(entity: Readonly<Record<string, unknown>>, key: string): number | null {
  const value = Object.fromEntries(Object.entries(entity))[key];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function collectionEntries(database: EduTrackDatabase, key: CollectionKey): readonly DomainEntity[] {
  switch (key) {
    case "schools": return database.schools;
    case "staffUsers": return database.staffUsers;
    case "students": return database.students;
    case "guardians": return database.guardians;
    case "studentGuardians": return [];
    case "assessmentDefinitions": return database.assessmentDefinitions;
    case "assessmentVersions": return database.assessmentVersions;
    case "rubricDefinitions": return database.rubricDefinitions;
    case "rubricVersions": return database.rubricVersions;
    case "curriculumDefinitions": return database.curriculumDefinitions;
    case "curriculumVersions": return database.curriculumVersions;
    case "lessonTemplates": return database.lessonTemplates;
    case "enrolments": return database.enrolments;
    case "lessonSessions": return database.lessonSessions;
    case "assessmentSessions": return database.assessmentSessions;
    case "reviews": return database.reviews;
    case "reportVersions": return database.reportVersions;
    case "reportShares": return database.reportShares;
    case "parentDecisions": return database.parentDecisions;
    case "activityRecords": return database.activityRecords;
  }
}

function resourceCollections(envelope: Tuition360ResourceEnvelope): readonly CollectionKey[] {
  switch (envelope.resource) {
    case "dashboard": return ["activityRecords"];
    case "students": return ["schools", "staffUsers", "students", "guardians", "activityRecords"];
    case "curricula": return ["assessmentDefinitions", "assessmentVersions", "rubricDefinitions", "rubricVersions", "curriculumDefinitions", "curriculumVersions", "lessonTemplates", "activityRecords"];
    case "enrolments": return ["enrolments", "activityRecords"];
    case "screenings": return ["assessmentSessions", "activityRecords"];
    case "lessons": return ["lessonSessions", "activityRecords"];
    case "reviews": return ["reviews", "assessmentSessions", "activityRecords"];
    case "reports": return ["reportVersions", "reportShares", "parentDecisions", "activityRecords"];
  }
}

function payloadForEntity(collection: CollectionKey, entity: DomainEntity): string {
  return JSON.stringify(collection === "reportShares" ? { ...entity, token: "" } : entity);
}

function commonValues(
  collection: CollectionKey,
  entity: DomainEntity,
  payload: string,
  now: string,
  studentIdOverride: string | null,
): readonly SqlValue[] {
  return [
    entity.id,
    stringField(entity, "schoolId"),
    stringField(entity, "studentId") ?? studentIdOverride,
    stringField(entity, "guardianId"),
    stringField(entity, "enrolmentId"),
    stringField(entity, "definitionId"),
    stringField(entity, "curriculumVersionId"),
    stringField(entity, "assessmentVersionId"),
    stringField(entity, "rubricVersionId"),
    stringField(entity, "lessonTemplateId"),
    stringField(entity, "sessionId"),
    stringField(entity, "reportVersionId"),
    stringField(entity, "entityType"),
    stringField(entity, "entityId"),
    stringField(entity, "teacherId") ?? stringField(entity, "assignedTeacherId"),
    stringField(entity, "status"),
    stringField(entity, "kind"),
    numberField(entity, "versionNumber"),
    collection === "reportShares" ? null : stringField(entity, "token"),
    stringField(entity, "expiresAt"),
    payload,
    now,
  ];
}

function insertEntityStatement(
  database: D1Database,
  collection: CollectionKey,
  entity: DomainEntity,
  now: string,
  tokenHash: string | null,
  studentIdOverride: string | null = null,
): D1Statement {
  const table = COLLECTION_TABLES[collection];
  const payload = payloadForEntity(collection, entity);
  const extraColumns = collection === "assessmentSessions"
    ? ["recommendation_curriculum_version_id"]
    : collection === "enrolments"
      ? ["source_screening_id"]
      : collection === "reportVersions"
        ? ["recommendation_curriculum_version_id"]
        : [];
  const extraValues = collection === "assessmentSessions"
    ? [stringField(entity, "recommendationCurriculumVersionId")]
    : collection === "enrolments"
      ? [stringField(entity, "sourceScreeningId")]
      : collection === "reportVersions"
        ? [stringField(entity, "recommendationCurriculumVersionId")]
        : [];
  const columns = `id, school_id, student_id, guardian_id, enrolment_id, definition_id,
       curriculum_version_id, assessment_version_id, rubric_version_id,
       lesson_template_id, session_id, report_version_id, entity_type, entity_id,
       teacher_id, status, kind, version_number, token_hash, expires_at, payload,
       updated_at${extraColumns.length > 0 ? `, ${extraColumns.join(", ")}` : ""}`;
  const placeholders = [...commonValues(collection, entity, payload, now, studentIdOverride), ...extraValues]
    .map(() => "?")
    .join(", ");
  const values = [...commonValues(collection, entity, payload, now, studentIdOverride), ...extraValues]
    .map((value, index) => index === 18 ? tokenHash : value);
  return database.prepare(
    `INSERT INTO ${table} (${columns}) VALUES (${placeholders})`,
  ).bind(...values);
}

function parseRows(rows: readonly StoredRow[]): readonly DomainEntity[] {
  return rows.flatMap((row) => {
    try {
      const value: unknown = JSON.parse(row.payload);
      return isRecord(value) && typeof value.id === "string" ? [{ id: value.id, ...value }] : [];
    } catch (error: unknown) {
      if (error instanceof SyntaxError) return [];
      throw error;
    }
  });
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function revisionKey(resource: Tuition360Resource): string {
  return `tuition360:${resource}`;
}

export class D1EduTrackRepository {
  constructor(private readonly database: D1Database) {}

  async readResource(resource: Tuition360Resource): Promise<Tuition360ResourceResponse> {
    const database = await this.load();
    const revisionRow = await this.database
      .prepare(`SELECT revision FROM ${RESOURCE_REVISION_TABLE} WHERE resource_key = ?`)
      .bind(revisionKey(resource))
      .first<RevisionRow>();
    const envelope = extractTuition360Resource(database, resource);
    return { resource, revision: revisionRow?.revision ?? 0, payload: envelope.payload };
  }

  async replaceResource(
    envelope: Tuition360ResourceEnvelope,
    expectedRevision: number,
    additionalStatements: readonly Tuition360D1Statement[] = [],
  ): Promise<number | null> {
    const revisions = await this.replaceResources([{ envelope, expectedRevision }], additionalStatements);
    return revisions?.get(envelope.resource) ?? null;
  }

  async replaceResources(
    writes: readonly Tuition360D1ResourceWrite[],
    additionalStatements: readonly Tuition360D1Statement[] = [],
  ): Promise<ReadonlyMap<Tuition360Resource, number> | null> {
    if (writes.length === 0) return new Map();
    const currentRevisions = await Promise.all(writes.map(async (write) => {
      const current = await this.database
        .prepare(`SELECT revision FROM ${RESOURCE_REVISION_TABLE} WHERE resource_key = ?`)
        .bind(revisionKey(write.envelope.resource))
        .first<RevisionRow>();
      return [write.envelope.resource, current?.revision ?? 0] as const;
    }));
    const currentByResource = new Map(currentRevisions);
    if (writes.some((write) => currentByResource.get(write.envelope.resource) !== write.expectedRevision)) return null;
    const before = await this.load();
    const nextDatabase = writes.reduce((database, write) => mergeTuition360Resource(database, write.envelope), before);
    validateResourceTransition(before, nextDatabase, writes[0].envelope.resource);

    const now = new Date().toISOString();
    const statements: D1Statement[] = [];
    const tokenHashes = writes.some((write) => write.envelope.resource === "reports") ? await this.readTokenHashes() : new Map<string, string>();
    for (const write of writes) {
      const currentRevision = currentByResource.get(write.envelope.resource) ?? 0;
      statements.push(...this.revisionStatements(write.envelope.resource, write.expectedRevision, currentRevision + 1, now));
    }
    statements.push(...additionalStatements);
    const resources = new Set(writes.map((write) => write.envelope.resource));
    const collections = [...new Set(writes.flatMap((write) => resourceCollections(write.envelope)))];
    if (resources.has("students") || resources.has("screenings")) {
      statements.push(this.database.prepare("DELETE FROM tuition360_screening_results"));
    }
    if (resources.has("students")) statements.push(this.database.prepare("DELETE FROM tuition360_student_guardians"));
    for (const collection of collections) {
      const table = COLLECTION_TABLES[collection];
      const predicate = collection === "assessmentSessions"
        ? resources.has("screenings") ? " WHERE kind = 'screening'" : " WHERE kind <> 'screening'"
        : "";
      statements.push(this.database.prepare(`DELETE FROM ${table}${predicate}`));
      for (const entity of collectionEntries(nextDatabase, collection)) {
        const tokenHash = collection === "reportShares"
          ? await this.shareTokenHash(entity, tokenHashes)
          : null;
        const studentId = collection === "reportShares"
          ? nextDatabase.reportVersions.find((report) => report.id === stringField(entity, "reportVersionId"))?.studentId ?? null
          : null;
        statements.push(insertEntityStatement(this.database, collection, entity, now, tokenHash, studentId));
      }
    }
    if (resources.has("students")) {
      const legacyLinks = nextDatabase.guardians.flatMap((guardian) => guardian.studentId === undefined
        ? []
        : [{ studentId: guardian.studentId, guardianId: guardian.id, isPrimary: false, createdAt: now }]);
      const links = [...nextDatabase.studentGuardians, ...legacyLinks].filter((link, index, all) =>
        all.findIndex((candidate) => candidate.studentId === link.studentId && candidate.guardianId === link.guardianId) === index,
      );
      for (const link of links) {
        statements.push(this.database.prepare(
          "INSERT INTO tuition360_student_guardians (student_id, guardian_id, is_primary, created_at) VALUES (?, ?, ?, ?)",
        ).bind(link.studentId, link.guardianId, link.isPrimary ? 1 : 0, link.createdAt));
      }
    }
    if (resources.has("students") || resources.has("screenings")) statements.push(...this.screeningResultStatements(nextDatabase, now));
    let results: readonly D1Result[];
    try {
      results = await this.database.batch(statements);
    } catch (error: unknown) {
      const latest = await Promise.all(writes.map(async (write) => {
        const row = await this.database
          .prepare(`SELECT revision FROM ${RESOURCE_REVISION_TABLE} WHERE resource_key = ?`)
          .bind(revisionKey(write.envelope.resource))
          .first<RevisionRow>();
        return [write.envelope.resource, row?.revision ?? 0] as const;
      }));
      if (writes.some((write) => new Map(latest).get(write.envelope.resource) !== write.expectedRevision)) return null;
      throw error;
    }
    if (results.some((result) => !result.success)) throw new Error("Tuition360 resource persistence failed");
    return new Map(writes.map((write) => [write.envelope.resource, (currentByResource.get(write.envelope.resource) ?? 0) + 1] as const));
  }

  async load(): Promise<EduTrackDatabase> {
    const values = await Promise.all(Object.entries(COLLECTION_TABLES).filter(([collection]) => collection !== "studentGuardians").map(async ([collection, table]) => {
      const rows = await this.database.prepare(`SELECT payload FROM ${table}`).all<StoredRow>();
      return [collection, parseRows(rows.results)] as const;
    }));
    const links = await this.database.prepare(
      "SELECT student_id, guardian_id, is_primary, created_at FROM tuition360_student_guardians",
    ).all<StudentGuardianRow>();
    const candidate = {
      ...Object.fromEntries(values),
      studentGuardians: links.results.map((link) => ({
        studentId: link.student_id,
        guardianId: link.guardian_id,
        isPrimary: link.is_primary === true || link.is_primary === 1,
        createdAt: link.created_at,
      })),
    };
    return isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
  }

  async findParentReport(token: string): Promise<Readonly<Record<string, unknown>> | null> {
    const tokenHash = await hashToken(token);
    const share = await this.findActiveParentShare(tokenHash);
    if (!share) return null;
    const report = await this.database.prepare(
      "SELECT payload FROM tuition360_report_versions WHERE id = ? AND student_id = ? LIMIT 1",
    ).bind(share.report_version_id, share.student_id).first<StoredRow>();
    const student = await this.database.prepare(
      "SELECT payload FROM tuition360_students WHERE id = ? LIMIT 1",
    ).bind(share.student_id).first<StoredRow>();
    const guardian = await this.database.prepare(
      `SELECT payload FROM tuition360_guardians
       WHERE id = ? AND (student_id = ? OR EXISTS (
         SELECT 1 FROM tuition360_student_guardians
         WHERE guardian_id = tuition360_guardians.id AND student_id = ?
       )) LIMIT 1`,
    ).bind(share.guardian_id, share.student_id, share.student_id).first<StoredRow>();
    if (!report || !student || !guardian) return null;
    const reportEntity = parseRows([report])[0] ?? null;
    const recommendationId = reportEntity ? stringField(reportEntity, "recommendationCurriculumDefinitionId") : null;
    const recommendation = recommendationId
      ? await this.database.prepare(
        "SELECT payload FROM tuition360_curriculum_definitions WHERE id = ? LIMIT 1",
      ).bind(recommendationId).first<StoredRow>()
      : null;
    const decision = await this.database.prepare(
      "SELECT payload FROM tuition360_parent_decisions WHERE report_version_id = ? AND student_id = ? AND guardian_id = ? LIMIT 1",
    ).bind(share.report_version_id, share.student_id, share.guardian_id).first<StoredRow>();
    return {
      report: reportEntity,
      student: parseRows([student])[0] ?? null,
      guardian: parseRows([guardian])[0] ?? null,
      recommendation: recommendation ? parseRows([recommendation])[0] ?? null : null,
      decision: decision ? parseRows([decision])[0] ?? null : null,
    };
  }

  async recordParentDecision(
    token: string,
    decision: "accepted" | "discussion_requested",
  ): Promise<Readonly<Record<string, unknown>> | null> {
    const tokenHash = await hashToken(token);
    const share = await this.findActiveParentShare(tokenHash);
    if (!share) return null;
    const current = await this.findParentReport(token);
    if (!current || !isRecord(current.report) || !isRecord(current.guardian)) return null;
    const report = current.report;
    const guardian = current.guardian;
    if (isRecord(current.decision)) return current;
    const now = new Date().toISOString();
    const reportVersionId = stringField(report, "id");
    const studentId = stringField(report, "studentId");
    const guardianId = stringField(guardian, "id");
    if (!reportVersionId || !studentId || guardianId !== share.guardian_id || studentId !== share.student_id) return null;
    const recommendationId = stringField(report, "recommendationCurriculumDefinitionId");
    const parentDecision = {
      id: `PD-${crypto.randomUUID()}`,
      reportVersionId,
      guardianId,
      studentId,
      recommendationCurriculumDefinitionId: recommendationId,
      decision,
      decidedAt: now,
    };
    const activity = {
      id: `ACT-${crypto.randomUUID()}`,
      type: "parent_decision",
      studentId,
      entityType: "report_version",
      entityId: reportVersionId,
      actorStaffId: null,
      occurredAt: now,
      summary: decision === "accepted" ? "Parent accepted recommendation" : "Parent requested discussion",
      tone: decision === "accepted" ? "teal" : "amber",
    };
    const reportRevision = await this.readRevision("reports");
    const enrolmentRevision = decision === "accepted" ? await this.readRevision("enrolments") : null;
    const statements: D1Statement[] = [
      ...this.revisionStatements("reports", reportRevision, reportRevision + 1, now),
      insertEntityStatement(this.database, "parentDecisions", parentDecision, now, null),
      insertEntityStatement(this.database, "activityRecords", activity, now, null),
      this.database.prepare(
        `UPDATE tuition360_parent_report_access
         SET status = 'viewed', payload = json_set(payload, '$.status', 'viewed'), updated_at = ?
         WHERE token_hash = ? AND status IN ('sent', 'viewed')`,
      ).bind(now, tokenHash),
    ];
    if (decision === "accepted" && recommendationId) {
      if (enrolmentRevision === null) throw new Error("Missing enrolment revision");
      statements.unshift(...this.revisionStatements("enrolments", enrolmentRevision, enrolmentRevision + 1, now));
      const recommendationVersionId = stringField(report, "recommendationCurriculumVersionId");
      const update = recommendationVersionId
        ? this.database.prepare(
          `UPDATE tuition360_enrolments
           SET status = 'parent_accepted', payload = json_set(payload, '$.status', 'parent_accepted'), updated_at = ?
           WHERE student_id = ? AND status = 'recommended' AND curriculum_version_id = ?`,
        ).bind(now, studentId, recommendationVersionId)
        : this.database.prepare(
          `UPDATE tuition360_enrolments
           SET status = 'parent_accepted', payload = json_set(payload, '$.status', 'parent_accepted'), updated_at = ?
           WHERE student_id = ? AND status = 'recommended'
             AND curriculum_version_id IN (
               SELECT id FROM tuition360_curriculum_versions WHERE definition_id = ?
             )`,
        ).bind(now, studentId, recommendationId);
      statements.push(update);
    }
    const results = await this.database.batch(statements);
    if (results.some((result) => !result.success)) throw new Error("Tuition360 parent decision persistence failed");
    return this.findParentReport(token);
  }

  private async findActiveParentShare(tokenHash: string): Promise<ParentShareRow | null> {
    const share = await this.database.prepare(
      `SELECT report_version_id, student_id, guardian_id, expires_at, status
       FROM tuition360_parent_report_access
       WHERE token_hash = ? AND status IN ('sent', 'viewed')
       LIMIT 1`,
    ).bind(tokenHash).first<ParentShareRow>();
    return share && (share.expires_at === null || share.expires_at > new Date().toISOString()) ? share : null;
  }

  private async readRevision(resource: Tuition360Resource): Promise<number> {
    const row = await this.database
      .prepare(`SELECT revision FROM ${RESOURCE_REVISION_TABLE} WHERE resource_key = ?`)
      .bind(revisionKey(resource))
      .first<RevisionRow>();
    return row?.revision ?? 0;
  }

  private revisionStatements(
    resource: Tuition360Resource,
    expectedRevision: number,
    nextRevision: number,
    now: string,
  ): readonly D1Statement[] {
    return [
      this.database.prepare(
        `INSERT INTO ${RESOURCE_REVISION_TABLE} (resource_key, revision, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(resource_key) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at
         WHERE revision = ?`,
      ).bind(revisionKey(resource), nextRevision, now, expectedRevision),
      this.database.prepare(
        `INSERT INTO ${RESOURCE_REVISION_TABLE} (resource_key, revision, updated_at)
         SELECT NULL, NULL, NULL WHERE changes() = 0`,
      ),
    ];
  }

  private async readTokenHashes(): Promise<Map<string, string>> {
    const rows = await this.database.prepare(
      "SELECT id, token_hash FROM tuition360_parent_report_access",
    ).all<TokenHashRow>();
    return new Map(rows.results.flatMap((row) => row.token_hash === null ? [] : [[row.id, row.token_hash] as const]));
  }

  private async shareTokenHash(entity: DomainEntity, existing: ReadonlyMap<string, string>): Promise<string | null> {
    const token = stringField(entity, "token");
    return token && token.length > 0 ? hashToken(token) : existing.get(entity.id) ?? null;
  }

  private screeningResultStatements(database: EduTrackDatabase, now: string): readonly D1Statement[] {
    const statements: D1Statement[] = [];
    for (const session of database.assessmentSessions) {
      if (session.kind !== "screening") continue;
      for (const result of session.criterionResults) {
        statements.push(this.database.prepare(
          `INSERT INTO tuition360_screening_results
           (id, screening_session_id, student_id, criterion_id, label, weight, score, payload, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          `${session.id}:${result.criterionId}`,
          session.id,
          session.studentId,
          result.criterionId,
          result.label,
          result.weight,
          result.score,
          JSON.stringify(result),
          now,
        ));
      }
    }
    return statements;
  }
}
