import {
  extractTuition360Resource,
  mergeTuition360Resource,
  type Tuition360Resource,
  type Tuition360ResourceEnvelope,
  type Tuition360ResourceResponse,
} from "../../app/data/api-contract";
import { emptyDatabase, isEduTrackDatabase, type EduTrackDatabase } from "../../app/data/storage";
import {
  isActivityType,
  type ActivityRecord,
  type ActivityType,
  type AssessmentSession,
  type CurriculumDefinition,
  type CurriculumVersion,
  type Enrolment,
  type Guardian,
  type LessonSession,
  type LessonTemplate,
  type ReportVersion,
  type Review,
  type Student,
  type TakeHomeNote,
} from "../../app/lib/domain/types";
import { lessonSessionTransitionError } from "../../app/lib/domain/lesson-validation";
import { takeHomeNoteTransitionError, takeHomeNoteSourceReferenceError } from "../../app/lib/domain/take-home-validation";
import { InvalidDomainTransitionError, validateResourceTransition } from "../domain-validation";
import type { Tuition360AccessScope } from "../integration/access-control/access-scope";
import type { PageCursor } from "../pagination";

type DomainEntity = Readonly<{ readonly id: string }>;
type ParsedEntity = DomainEntity & Readonly<Record<string, unknown>>;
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
  takeHomeNotes: "tuition360_take_home_notes",
  assessmentSessions: "tuition360_assessment_sessions",
  reviews: "tuition360_reviews",
  reportVersions: "tuition360_report_versions",
  reportShares: "tuition360_parent_report_access",
  parentDecisions: "tuition360_parent_decisions",
  activityRecords: "tuition360_activity_records",
} as const satisfies Readonly<Record<CollectionKey, string>>;

const PERSISTENCE_ORDER: readonly CollectionKey[] = [
  "schools", "staffUsers", "students", "guardians", "assessmentDefinitions", "assessmentVersions",
  "rubricDefinitions", "rubricVersions", "curriculumDefinitions", "curriculumVersions",
  "lessonTemplates", "enrolments", "lessonSessions", "takeHomeNotes", "assessmentSessions", "reviews",
  "reportVersions", "reportShares", "parentDecisions",
  "studentGuardians", "activityRecords",
];

const RESOURCE_REVISION_TABLE = "tuition360_resource_revisions";

/**
 * Ceiling on how many activity records GET /api/dashboard returns. The
 * client only ever renders a handful of the most recent entries (see
 * ContentView's curriculum-activity feed), so this is generous headroom
 * rather than a tight limit — see readResource("dashboard").
 */
const DASHBOARD_ACTIVITY_LIMIT = 300;

type StoredRow = Readonly<{ readonly id?: string; readonly payload: string }>;
type RevisionRow = Readonly<{ readonly revision: number }>;
type ColumnRow = Readonly<{ readonly name: string }>;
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

export type Tuition360LessonMutation = Readonly<{
  readonly enrolment: Enrolment | null;
  readonly lessonSessions: readonly LessonSession[];
  /**
   * Review scaffolding startEnrolment() backfills when an enrolment reaches
   * delivery without any (e.g. one created via completeScreening's
   * recommendation path rather than createEnrolment/createNextEnrolment).
   * Almost always empty — only non-empty the first time a given enrolment
   * starts delivery with no reviews yet.
   */
  readonly reviews: readonly Review[];
  readonly activityRecords: readonly ActivityRecord[];
  readonly expectedLessonRevision: number;
  readonly expectedEnrolmentRevision: number;
}>;

export type Tuition360TakeHomeMutation = Readonly<{
  readonly note: TakeHomeNote;
  readonly activityRecords: readonly ActivityRecord[];
  readonly expectedAssignmentRevision: number;
}>;

export type Tuition360ReviewMutation = Readonly<{
  readonly review: Review;
  readonly assessmentSession: AssessmentSession;
  readonly report: ReportVersion | null;
  readonly supersededReport: ReportVersion | null;
  readonly enrolment: Enrolment | null;
  readonly activityRecords: readonly ActivityRecord[];
  readonly expectedRevisions: ReadonlyMap<Tuition360Resource, number>;
}>;

export type Tuition360NextEnrolmentMutation = Readonly<{
  readonly enrolment: Enrolment;
  readonly reviews: readonly Review[];
  readonly activityRecords: readonly ActivityRecord[];
  readonly expectedRevisions: ReadonlyMap<Tuition360Resource, number>;
}>;

/** E1 (next-version-local/provisional) — analogous to Tuition360NextEnrolmentMutation for `createProgressionEnrolment`. */
export type Tuition360ProgressionEnrolmentMutation = Readonly<{
  readonly enrolment: Enrolment;
  readonly reviews: readonly Review[];
  readonly activityRecords: readonly ActivityRecord[];
  readonly expectedRevisions: ReadonlyMap<Tuition360Resource, number>;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMissingTableError(value: unknown): boolean {
  return value instanceof Error && /no such table/i.test(value.message);
}

/**
 * Escapes SQLite LIKE metacharacters (`%`, `_`, and the escape character
 * itself) in free-text search input before wrapping it as a substring
 * pattern, so a literal `%` or `_` typed by staff searches for that literal
 * character rather than being interpreted as a wildcard — the "SQL wildcard
 * abuse" the N5 search contract requires guarding against. The value is
 * still bound as a parameter (never string-built into the SQL), this only
 * changes what the bound pattern *means*.
 */
function likePattern(q: string): string {
  const escaped = q.replace(/[\\%_]/g, (match) => `\\${match}`);
  return `%${escaped}%`;
}

function nameFromPayload(payload: string): string {
  try {
    const value: unknown = JSON.parse(payload);
    return isRecord(value) && typeof value.name === "string" ? value.name : "";
  } catch {
    return "";
  }
}

function numberFromPayload(payload: string, key: string): number {
  try {
    const value: unknown = JSON.parse(payload);
    return isRecord(value) && typeof value[key] === "number" ? (value[key] as number) : 0;
  } catch {
    return 0;
  }
}

function stringFromPayload(payload: string, key: string): string {
  try {
    const value: unknown = JSON.parse(payload);
    return isRecord(value) && typeof value[key] === "string" ? (value[key] as string) : "";
  } catch {
    return "";
  }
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
    case "takeHomeNotes": return database.takeHomeNotes;
    case "assessmentSessions": return database.assessmentSessions;
    case "reviews": return database.reviews;
    case "reportVersions": return database.reportVersions;
    case "reportShares": return database.reportShares;
    case "parentDecisions": return database.parentDecisions;
    case "activityRecords": return database.activityRecords;
  }
}

function resourceCollections(resource: Tuition360Resource): readonly CollectionKey[] {
  switch (resource) {
    case "dashboard": return ["activityRecords"];
    case "students": return ["schools", "staffUsers", "students", "guardians", "studentGuardians"];
    case "curricula": return ["assessmentDefinitions", "assessmentVersions", "rubricDefinitions", "rubricVersions", "curriculumDefinitions", "curriculumVersions", "lessonTemplates"];
    case "enrolments": return ["enrolments"];
    case "screenings": return ["assessmentSessions"];
    case "lessons": return ["lessonSessions"];
    case "assignments": return ["takeHomeNotes"];
    case "reviews": return ["reviews", "assessmentSessions"];
    case "reports": return ["reportVersions", "reportShares", "parentDecisions"];
  }
}

function payloadForEntity(collection: CollectionKey, entity: DomainEntity): string {
  return JSON.stringify(collection === "reportShares" ? { ...entity, token: "" } : entity);
}

function enrolmentPayloadEntity(entity: DomainEntity, supportsRelationshipMetadata: boolean): ParsedEntity {
  if (!supportsRelationshipMetadata) return { ...entity };
  return {
    ...entity,
    relationshipType: stringField(entity, "relationshipType") ?? "independent",
    predecessorEnrolmentId: stringField(entity, "predecessorEnrolmentId"),
  };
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
    collection === "guardians" ? null : stringField(entity, "studentId") ?? studentIdOverride,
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
  supportsNextProvenance = false,
  supportsRelationshipMetadata = false,
  supportsDeliveryStartedAt = false,
): D1Statement {
  if (collection === "takeHomeNotes") {
    if (!isTakeHomeNote(entity)) throw new InvalidDomainTransitionError("take_home_note_payload_invalid");
    return insertTakeHomeNoteStatement(database, entity);
  }
  const table = COLLECTION_TABLES[collection];
  const persistedEntity = collection === "enrolments"
    ? enrolmentPayloadEntity(entity, supportsRelationshipMetadata)
    : entity;
  const payload = payloadForEntity(collection, persistedEntity);
  const extraColumns = collection === "assessmentSessions"
    ? ["recommendation_curriculum_version_id"]
    : collection === "enrolments"
      ? ["source_screening_id", ...(supportsNextProvenance ? ["previous_enrolment_id", "source_review_id"] : []), ...(supportsRelationshipMetadata ? ["relationship_type", "predecessor_enrolment_id"] : []), ...(supportsDeliveryStartedAt ? ["delivery_started_at"] : [])]
      : collection === "reportVersions"
        ? ["recommendation_curriculum_version_id"]
        : [];
  const extraValues = collection === "assessmentSessions"
    ? [stringField(entity, "recommendationCurriculumVersionId")]
    : collection === "enrolments"
      ? [stringField(entity, "sourceScreeningId"), ...(supportsNextProvenance ? [stringField(entity, "previousEnrolmentId"), stringField(entity, "sourceReviewId")] : []), ...(supportsRelationshipMetadata ? [stringField(entity, "relationshipType") ?? "independent", stringField(entity, "predecessorEnrolmentId")] : [])]
      : collection === "reportVersions"
        ? [stringField(entity, "recommendationCurriculumVersionId")]
        : [];
  const columns = `id, school_id, student_id, guardian_id, enrolment_id, definition_id,
       curriculum_version_id, assessment_version_id, rubric_version_id,
       lesson_template_id, session_id, report_version_id, entity_type, entity_id,
       teacher_id, status, kind, version_number, token_hash, expires_at, payload,
       updated_at${extraColumns.length > 0 ? `, ${extraColumns.join(", ")}` : ""}`;
  const insertValues = [...commonValues(collection, entity, payload, now, studentIdOverride), ...extraValues];
  const placeholders = [
    ...insertValues.map(() => "?"),
    ...(collection === "enrolments" && supportsDeliveryStartedAt
      ? ["COALESCE((SELECT delivery_started_at FROM tuition360_enrolments WHERE id = ?), CASE WHEN ? IN ('in_progress', 'completed') THEN CURRENT_TIMESTAMP ELSE NULL END)"]
      : []),
  ].join(", ");
  const values = insertValues
    .map((value, index) => index === 18 ? tokenHash : value);
  if (collection === "enrolments" && supportsDeliveryStartedAt) {
    values.push(entity.id, stringField(entity, "status") ?? "");
  }
  return database.prepare(
    `INSERT INTO ${table} (${columns}) VALUES (${placeholders})
     ON CONFLICT(id) DO UPDATE SET
       school_id = excluded.school_id, student_id = excluded.student_id,
       guardian_id = excluded.guardian_id, enrolment_id = excluded.enrolment_id,
       definition_id = excluded.definition_id, curriculum_version_id = excluded.curriculum_version_id,
       assessment_version_id = excluded.assessment_version_id, rubric_version_id = excluded.rubric_version_id,
       lesson_template_id = excluded.lesson_template_id, session_id = excluded.session_id,
       report_version_id = excluded.report_version_id, entity_type = excluded.entity_type,
       entity_id = excluded.entity_id, teacher_id = excluded.teacher_id, status = excluded.status,
       kind = excluded.kind, version_number = excluded.version_number,
       token_hash = COALESCE(excluded.token_hash, token_hash), expires_at = excluded.expires_at,
       payload = excluded.payload, updated_at = excluded.updated_at${collection === "enrolments" && supportsNextProvenance ? ", previous_enrolment_id = excluded.previous_enrolment_id, source_review_id = excluded.source_review_id" : ""}${collection === "enrolments" && supportsRelationshipMetadata ? ", relationship_type = excluded.relationship_type, predecessor_enrolment_id = excluded.predecessor_enrolment_id" : ""}${collection === "enrolments" && supportsDeliveryStartedAt ? ", delivery_started_at = excluded.delivery_started_at" : ""}`,
  ).bind(...values);
}

function updateLegacyEnrolmentStatement(database: D1Database, entity: DomainEntity, now: string): D1Statement {
  const persistedEntity = enrolmentPayloadEntity(entity, true);
  return database.prepare(
    `UPDATE tuition360_enrolments
     SET student_id = ?, curriculum_version_id = ?, teacher_id = ?, status = ?,
         payload = ?, updated_at = ?, relationship_type = ?, predecessor_enrolment_id = ?
     WHERE id = ?`,
  ).bind(
    stringField(entity, "studentId"),
    stringField(entity, "curriculumVersionId"),
    stringField(entity, "teacherId"),
    stringField(entity, "status"),
    payloadForEntity("enrolments", persistedEntity),
    now,
    stringField(persistedEntity, "relationshipType"),
    stringField(persistedEntity, "predecessorEnrolmentId"),
    entity.id,
  );
}

function insertTakeHomeNoteStatement(database: D1Database, note: TakeHomeNote): D1Statement {
  return database.prepare(
    `INSERT INTO tuition360_take_home_notes
      (id, student_id, enrolment_id, lesson_session_id, author_staff_id, note,
       created_at, updated_at, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       note = excluded.note, updated_at = excluded.updated_at, payload = excluded.payload`,
  ).bind(
    note.id,
    note.studentId,
    note.enrolmentId,
    note.lessonSessionId,
    note.authorStaffId,
    note.note,
    note.createdAt,
    note.updatedAt,
    payloadForEntity("takeHomeNotes", note),
  );
}

function insertReviewStatement(database: D1Database, review: Review, now: string): D1Statement {
  const payload = payloadForEntity("reviews", review);
  const values = [
    ...commonValues("reviews", review, payload, now, null),
    review.reviewerId ?? null,
    review.revision ?? 1,
    review.createdAt ?? now,
    review.completedAt ?? null,
  ];
  return database.prepare(
    `INSERT INTO tuition360_reviews
      (id, school_id, student_id, guardian_id, enrolment_id, definition_id,
       curriculum_version_id, assessment_version_id, rubric_version_id,
       lesson_template_id, session_id, report_version_id, entity_type, entity_id,
       teacher_id, status, kind, version_number, token_hash, expires_at, payload,
       updated_at, reviewer_id, revision, created_at, completed_at)
     VALUES (${values.map(() => "?").join(", ")})
     ON CONFLICT(id) DO UPDATE SET
       school_id = excluded.school_id, student_id = excluded.student_id,
       enrolment_id = excluded.enrolment_id, curriculum_version_id = excluded.curriculum_version_id,
       session_id = excluded.session_id, report_version_id = excluded.report_version_id,
       teacher_id = excluded.teacher_id, status = excluded.status, kind = excluded.kind,
       version_number = excluded.version_number, payload = excluded.payload, updated_at = excluded.updated_at,
       reviewer_id = excluded.reviewer_id, revision = excluded.revision,
       created_at = excluded.created_at, completed_at = excluded.completed_at`,
  ).bind(...values);
}

function insertReportVersionStatement(database: D1Database, report: ReportVersion, now: string): D1Statement {
  const payload = payloadForEntity("reportVersions", report);
  const values = [
    ...commonValues("reportVersions", report, payload, now, null),
    report.recommendationCurriculumVersionId ?? null,
    report.reviewId ?? null,
  ];
  return database.prepare(
    `INSERT INTO tuition360_report_versions
      (id, school_id, student_id, guardian_id, enrolment_id, definition_id,
       curriculum_version_id, assessment_version_id, rubric_version_id,
       lesson_template_id, session_id, report_version_id, entity_type, entity_id,
       teacher_id, status, kind, version_number, token_hash, expires_at, payload,
       updated_at, recommendation_curriculum_version_id, review_id)
     VALUES (${values.map(() => "?").join(", ")})
     ON CONFLICT(id) DO UPDATE SET
       school_id = excluded.school_id, student_id = excluded.student_id,
       enrolment_id = excluded.enrolment_id, curriculum_version_id = excluded.curriculum_version_id,
       session_id = excluded.session_id, teacher_id = excluded.teacher_id, status = excluded.status,
       kind = excluded.kind, version_number = excluded.version_number, payload = excluded.payload,
       updated_at = excluded.updated_at, recommendation_curriculum_version_id = excluded.recommendation_curriculum_version_id,
       review_id = excluded.review_id`,
  ).bind(...values);
}

export class D1PayloadIntegrityError extends Error {
  readonly name = "D1PayloadIntegrityError";
  constructor(readonly collection: CollectionKey | string, readonly recordId: string) {
    super("Tuition360 persisted payload is invalid");
  }
}

export function payloadIntegrityLogFields(error: unknown): Readonly<Record<string, string>> {
  return error instanceof D1PayloadIntegrityError
    ? { resourceType: error.collection, recordId: error.recordId }
    : {};
}

function parseRows(rows: readonly StoredRow[], collection: CollectionKey | string): readonly ParsedEntity[] {
  return rows.flatMap((row) => {
    try {
      const value: unknown = JSON.parse(row.payload);
      const recordId = row.id ?? (isRecord(value) && typeof value.id === "string" ? value.id : "unknown");
      if (!isRecord(value) || typeof value.id !== "string" || row.id !== undefined && row.id !== value.id) throw new D1PayloadIntegrityError(collection, recordId);
      return [{ id: value.id, ...value }];
    } catch (error: unknown) {
      if (error instanceof D1PayloadIntegrityError) throw error;
      if (error instanceof SyntaxError) throw new D1PayloadIntegrityError(collection, row.id ?? "unknown");
      throw error;
    }
  });
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isOptionalString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function parseEnrolment(row: StoredRow): Enrolment {
  const value = parseRows([row], "enrolments")[0];
  if (!isRecord(value)
    || typeof value.id !== "string"
    || typeof value.studentId !== "string"
    || typeof value.curriculumVersionId !== "string"
    || typeof value.teacherId !== "string"
    || !isOptionalString(value.startDate)
    || !isOptionalString(value.expectedCompletionDate)
    || !isOptionalString(value.completedAt)
    || !["recommended", "parent_accepted", "enrolled", "in_progress", "completed", "cancelled"].includes(value.status as string)
    || typeof value.createdAt !== "string"
    || typeof value.updatedAt !== "string"
    || !isOptionalString(value.sourceScreeningId)
    || !isOptionalString(value.previousEnrolmentId)
    || !isOptionalString(value.sourceReviewId)
    || (value.relationshipType !== undefined && value.relationshipType !== "independent" && value.relationshipType !== "progression")
    || !isOptionalString(value.predecessorEnrolmentId)) {
    throw new D1PayloadIntegrityError("enrolments", row.id ?? "unknown");
  }
  return {
    id: value.id,
    studentId: value.studentId,
    curriculumVersionId: value.curriculumVersionId,
    teacherId: value.teacherId,
    startDate: value.startDate ?? null,
    expectedCompletionDate: value.expectedCompletionDate ?? null,
    completedAt: value.completedAt ?? null,
    status: value.status as Enrolment["status"],
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    sourceScreeningId: value.sourceScreeningId ?? null,
    previousEnrolmentId: value.previousEnrolmentId ?? null,
    sourceReviewId: value.sourceReviewId ?? null,
    // E1, optional/backward-compatible — see Enrolment["relationshipType"].
    ...(value.relationshipType !== undefined ? { relationshipType: value.relationshipType as Enrolment["relationshipType"] } : {}),
    predecessorEnrolmentId: value.predecessorEnrolmentId ?? null,
  };
}

function parseCurriculumVersion(row: StoredRow): CurriculumVersion {
  const value = parseRows([row], "curriculumVersions")[0];
  if (!isRecord(value)
    || typeof value.id !== "string"
    || typeof value.definitionId !== "string"
    || !isInteger(value.versionNumber)
    || value.versionNumber < 1
    || !["draft", "published", "archived"].includes(value.status as string)
    || !isInteger(value.midReviewLessonNumber)
    || value.midReviewLessonNumber < 1
    || !isInteger(value.expectedDurationWeeks)
    || value.expectedDurationWeeks < 1
    || typeof value.finalReviewRequirements !== "string"
    || !isOptionalString(value.publishedAt)
    || !isStringArray(value.lessonTemplateIds)) {
    throw new D1PayloadIntegrityError("curriculumVersions", row.id ?? "unknown");
  }
  return {
    id: value.id,
    definitionId: value.definitionId,
    versionNumber: value.versionNumber,
    status: value.status as CurriculumVersion["status"],
    midReviewLessonNumber: value.midReviewLessonNumber,
    expectedDurationWeeks: value.expectedDurationWeeks,
    finalReviewRequirements: value.finalReviewRequirements,
    publishedAt: value.publishedAt ?? null,
    lessonTemplateIds: value.lessonTemplateIds,
  };
}

function parseLessonTemplate(row: StoredRow): LessonTemplate {
  const value = parseRows([row], "lessonTemplates")[0];
  if (!isRecord(value)
    || typeof value.id !== "string"
    || typeof value.curriculumVersionId !== "string"
    || !isInteger(value.order)
    || value.order < 1
    || typeof value.title !== "string"
    || typeof value.overview !== "string"
    || !isStringArray(value.objectives)
    || !isStringArray(value.plannedActivities)) {
    throw new D1PayloadIntegrityError("lessonTemplates", row.id ?? "unknown");
  }
  return {
    id: value.id,
    curriculumVersionId: value.curriculumVersionId,
    order: value.order,
    title: value.title,
    overview: value.overview,
    objectives: value.objectives,
    plannedActivities: value.plannedActivities,
  };
}

function parseActivityRecord(row: StoredRow): ActivityRecord {
  const value = parseRows([row], "activityRecords")[0];
  if (!isRecord(value)
    || typeof value.id !== "string"
    || !isActivityType(value.type)
    || !isOptionalString(value.studentId)
    || !isOptionalString(value.entityType)
    || !isOptionalString(value.entityId)
    || !isOptionalString(value.actorStaffId)
    || typeof value.occurredAt !== "string"
    || typeof value.summary !== "string"
    || !["teal", "blue", "amber"].includes(value.tone as string)) {
    throw new D1PayloadIntegrityError("activityRecords", row.id ?? "unknown");
  }
  return {
    id: value.id,
    type: value.type as ActivityType,
    studentId: value.studentId ?? null,
    entityType: value.entityType ?? null,
    entityId: value.entityId ?? null,
    actorStaffId: value.actorStaffId ?? null,
    occurredAt: value.occurredAt,
    summary: value.summary,
    tone: value.tone as ActivityRecord["tone"],
  };
}

function isLessonTakeHomeSuggestion(value: unknown): boolean {
  return isRecord(value)
    && typeof value.templateTitle === "string"
    && typeof value.objective === "string"
    && isStringArray(value.instructions)
    && typeof value.suggestedDuration === "string"
    && (value.issuedAt === null || typeof value.issuedAt === "string");
}

function isTakeHomeNote(value: unknown): value is TakeHomeNote {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.studentId === "string"
    && typeof value.enrolmentId === "string"
    && typeof value.lessonSessionId === "string"
    && typeof value.authorStaffId === "string"
    && typeof value.note === "string"
    && typeof value.createdAt === "string"
    && typeof value.updatedAt === "string";
}

function isLessonSession(value: unknown): value is LessonSession {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.enrolmentId === "string"
    && typeof value.studentId === "string"
    && typeof value.lessonTemplateId === "string"
    && Number.isInteger(value.lessonOrder)
    && (value.status === "upcoming" || value.status === "current" || value.status === "completed")
    && (value.scheduledDate === null || typeof value.scheduledDate === "string")
    && (value.conductedAt === null || typeof value.conductedAt === "string")
    && isStringArray(value.plannedActivitiesSnapshot)
    && isStringArray(value.activitiesConducted)
    && typeof value.teacherObservations === "string"
    && (value.resultSummary === null || typeof value.resultSummary === "string")
    && (value.takeHome === null || isLessonTakeHomeSuggestion(value.takeHome));
}

function parseLessonSession(row: StoredRow): LessonSession {
  const value = parseRows([row], "lessonSessions")[0];
  if (!isLessonSession(value)) throw new D1PayloadIntegrityError("lessonSessions", row.id ?? "unknown");
  return value;
}

function parseTakeHomeNote(row: StoredRow): TakeHomeNote {
  const value: unknown = parseRows([row], "takeHomeNotes")[0];
  if (!isTakeHomeNote(value)) throw new D1PayloadIntegrityError("takeHomeNotes", row.id ?? "unknown");
  return value;
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function revisionKey(resource: Tuition360Resource): string {
  return `tuition360:${resource}`;
}

/**
 * Students a TEACHER-scoped caller may see: their own assigned roster, plus
 * any student reachable through an enrolment or assessment session where
 * they are the recorded teacher. Once a student is visible this way, every
 * table below scopes to it uniformly (per-student granularity, not
 * per-record-teacher-match), so a teacher sees a visible student's full
 * history rather than a patchwork of only the records they personally ran.
 */
const STUDENT_SCOPE_SUBQUERY = `(
  SELECT id FROM tuition360_students WHERE teacher_id = ?
  UNION
  SELECT student_id FROM tuition360_enrolments WHERE teacher_id = ?
  UNION
  SELECT student_id FROM tuition360_assessment_sessions WHERE teacher_id = ?
)`;

const STUDENT_ID_SCOPED_COLLECTIONS: ReadonlySet<CollectionKey> = new Set([
  "enrolments", "assessmentSessions", "lessonSessions", "takeHomeNotes",
  "reviews", "reportVersions", "reportShares", "parentDecisions",
]);

/**
 * A SQL boolean expression (no leading `WHERE`) plus its bind params, scoping
 * a given table to what `scope` may see. Always returns a real condition
 * (`1 = 1` for full access) so every call site can uniformly append it with
 * `WHERE ${sql}` or `WHERE id = ? AND (${sql})`, instead of branching on
 * whether a filter applies.
 *
 * Institution-wide configuration (schools, staff, curriculum/assessment/rubric
 * definitions and versions, lesson templates) is never scoped here: it isn't
 * personal data about a student and restricting it wasn't asked for.
 */
function scopeCondition(collection: CollectionKey, scope: Tuition360AccessScope): Readonly<{ readonly sql: string; readonly params: readonly string[] }> {
  if (scope.kind === "full") return { sql: "1 = 1", params: [] };
  const staffId = scope.staffId;
  const studentScopeParams = [staffId, staffId, staffId];
  switch (collection) {
    case "students":
      return { sql: `id IN ${STUDENT_SCOPE_SUBQUERY}`, params: studentScopeParams };
    case "guardians":
      return {
        sql: `id IN (SELECT guardian_id FROM tuition360_student_guardians WHERE student_id IN ${STUDENT_SCOPE_SUBQUERY})`,
        params: studentScopeParams,
      };
    case "studentGuardians":
      return { sql: `student_id IN ${STUDENT_SCOPE_SUBQUERY}`, params: studentScopeParams };
    case "activityRecords":
      return { sql: `(student_id IN ${STUDENT_SCOPE_SUBQUERY} OR student_id IS NULL)`, params: studentScopeParams };
    default:
      return STUDENT_ID_SCOPED_COLLECTIONS.has(collection)
        ? { sql: `student_id IN ${STUDENT_SCOPE_SUBQUERY}`, params: studentScopeParams }
        : { sql: "1 = 1", params: [] };
  }
}

export class D1EduTrackRepository {
  constructor(private readonly database: D1Database, private readonly scope: Tuition360AccessScope) {}

  async readResource(resource: Tuition360Resource): Promise<Tuition360ResourceResponse> {
    // The dashboard resource is a forever-growing activity feed — every lesson,
    // review, report, screening, and enrolment event appends a row and nothing
    // ever removes one. Every other resource's list read is at least bounded by
    // real-world class size (students, curricula, enrolments...), but this one
    // gets strictly worse over the lifetime of the centre with no natural
    // ceiling, and the client only ever renders a small recent slice of it
    // (see ContentView's curriculum activity feed) — so it's read bounded and
    // recency-ordered instead of loading the whole table like the other
    // resources' loadCollections() path does.
    const database = resource === "dashboard"
      ? (({ ...emptyDatabase(), activityRecords: await this.loadDashboardActivity() }) satisfies EduTrackDatabase)
      : await this.loadCollections(resourceCollections(resource));
    const revisionRow = await this.database
      .prepare(`SELECT revision FROM ${RESOURCE_REVISION_TABLE} WHERE resource_key = ?`)
      .bind(revisionKey(resource))
      .first<RevisionRow>();
    const envelope = extractTuition360Resource(database, resource);
    return { resource, revision: revisionRow?.revision ?? 0, payload: envelope.payload };
  }

  /**
   * Most recent activity records across the caller's scope, newest first.
   * Bounded by DASHBOARD_ACTIVITY_LIMIT — see readResource("dashboard").
   */
  private async loadDashboardActivity(): Promise<ActivityRecord[]> {
    const { sql, params } = scopeCondition("activityRecords", this.scope);
    let rows: { readonly results: StoredRow[] };
    try {
      rows = await this.database
        .prepare(`SELECT id, payload FROM tuition360_activity_records WHERE ${sql} ORDER BY json_extract(payload, '$.occurredAt') DESC, id DESC LIMIT ${DASHBOARD_ACTIVITY_LIMIT}`)
        .bind(...params)
        .all<StoredRow>();
    } catch (error: unknown) {
      if (isMissingTableError(error)) return [];
      throw error;
    }
    return rows.results.map(parseActivityRecord);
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
    const requestedCollections = new Set(writes.flatMap((write) => resourceCollections(write.envelope.resource)));
    const deferredCollections = new Set<string>();
    if (!requestedCollections.has("reviews")) deferredCollections.add("reviews");
    if (!requestedCollections.has("reportVersions")) deferredCollections.add("reportVersions");
    validateResourceTransition(before, nextDatabase, writes.map((write) => write.envelope.resource), deferredCollections);

    const now = new Date().toISOString();
    const statements: D1Statement[] = [];
    const tokenHashes = writes.some((write) => write.envelope.resource === "reports") ? await this.readTokenHashes() : new Map<string, string>();
    const t6ReviewColumns = requestedCollections.has("reviews") ? await this.tableColumns("tuition360_reviews") : new Set<string>();
    const t6ReportColumns = requestedCollections.has("reportVersions") ? await this.tableColumns("tuition360_report_versions") : new Set<string>();
    const t7EnrolmentColumns = requestedCollections.has("enrolments") ? await this.tableColumns("tuition360_enrolments") : new Set<string>();
    for (const write of writes) {
      const currentRevision = currentByResource.get(write.envelope.resource) ?? 0;
      statements.push(...this.revisionStatements(write.envelope.resource, write.expectedRevision, currentRevision + 1, now));
    }
    statements.push(...additionalStatements);
    const resources = new Set(writes.map((write) => write.envelope.resource));
    const collections = PERSISTENCE_ORDER.filter((collection) => requestedCollections.has(collection));
    if (resources.has("screenings") && resources.has("enrolments")) {
      const assessmentCollection = collections.find((collection) => collection === "assessmentSessions");
      if (assessmentCollection) {
        collections.splice(collections.indexOf(assessmentCollection), 1);
        collections.splice(collections.indexOf("enrolments"), 0, assessmentCollection);
      }
    }
    for (const collection of collections) {
      const previous = new Map(collectionEntries(before, collection).map((entity) => [entity.id, JSON.stringify(entity)]));
      if (collection === "lessonTemplates") {
        // `(curriculum_version_id, order)` is a unique index, and a reorder that swaps two
        // templates' positions (the common case) would otherwise UPSERT the new orders one
        // row at a time within the same transaction — SQLite checks UNIQUE constraints
        // immediately, not at commit, so the second row's new value can collide with the
        // first row's still-unwritten old value even though the final set of orders is
        // perfectly valid. Moving every changed row to a disjoint negative temporary order
        // first (SQLite orders are always positive) clears the index before any row claims
        // its real final position, so no interleaving of old/new values can ever collide.
        const existingIds = new Set(collectionEntries(before, collection).map((entity) => entity.id));
        const changedExisting = collectionEntries(nextDatabase, collection).filter(
          (entity) => existingIds.has(entity.id) && previous.get(entity.id) !== JSON.stringify(entity),
        );
        changedExisting.forEach((entity, index) => {
          statements.push(
            this.database
              .prepare("UPDATE tuition360_lesson_templates SET payload = json_set(payload, '$.order', ?) WHERE id = ?")
              .bind(-(index + 1), entity.id),
          );
        });
      }
      for (const entity of collectionEntries(nextDatabase, collection)) {
        if (previous.get(entity.id) === JSON.stringify(entity)) continue;
        const tokenHash = collection === "reportShares"
          ? await this.shareTokenHash(entity, tokenHashes)
          : null;
        const studentId = collection === "reportShares"
          ? nextDatabase.reportVersions.find((report) => report.id === stringField(entity, "reportVersionId"))?.studentId ?? null
          : null;
        const statement = collection === "reviews" && t6ReviewColumns.has("reviewer_id")
          ? insertReviewStatement(this.database, entity as Review, now)
          : collection === "reportVersions" && t6ReportColumns.has("review_id")
            ? insertReportVersionStatement(this.database, entity as ReportVersion, now)
            : insertEntityStatement(
              this.database,
              collection,
              entity,
              now,
              tokenHash,
              studentId,
              collection === "enrolments" && t7EnrolmentColumns.has("previous_enrolment_id"),
              collection === "enrolments" && t7EnrolmentColumns.has("relationship_type"),
              collection === "enrolments" && t7EnrolmentColumns.has("delivery_started_at"),
            );
        statements.push(statement);
      }
    }
    if (resources.has("students")) {
      const links = nextDatabase.studentGuardians;
      for (const link of before.studentGuardians) {
        if (!links.some((candidate) => candidate.studentId === link.studentId && candidate.guardianId === link.guardianId)) {
          statements.push(this.database.prepare(
            "DELETE FROM tuition360_student_guardians WHERE student_id = ? AND guardian_id = ?",
          ).bind(link.studentId, link.guardianId));
        }
      }
      for (const link of links) {
        statements.push(this.database.prepare(
          `INSERT INTO tuition360_student_guardians (student_id, guardian_id, is_primary, created_at)
           VALUES (?, ?, ?, ?) ON CONFLICT(student_id, guardian_id) DO UPDATE SET
           is_primary = excluded.is_primary, created_at = excluded.created_at`,
        ).bind(link.studentId, link.guardianId, link.isPrimary ? 1 : 0, link.createdAt));
      }
    }
    if (resources.has("screenings")) {
      const previousSessions = new Map(before.assessmentSessions.map((session) => [session.id, JSON.stringify(session)]));
      const changedSessions = nextDatabase.assessmentSessions.filter((session) => session.kind === "screening" && previousSessions.get(session.id) !== JSON.stringify(session));
      for (const session of changedSessions) {
        statements.push(this.database.prepare(
          "DELETE FROM tuition360_screening_results WHERE screening_session_id = ?",
        ).bind(session.id));
      }
      statements.push(...this.screeningResultStatements(nextDatabase, now, new Set(changedSessions.map((session) => session.id))));
    }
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
    return this.loadCollections(Object.keys(COLLECTION_TABLES) as CollectionKey[]);
  }

  async loadForResources(resources: readonly Tuition360Resource[]): Promise<EduTrackDatabase> {
    return this.loadCollections([...new Set(resources.flatMap(resourceCollections))]);
  }

  /**
   * Single-student detail (Student360 / GET /api/students/:id and its guardians
   * sub-route): scoped, targeted queries for exactly this student's own rows.
   * t1-api.ts's readStudent()/readGuardians() previously called
   * loadForResources(["students", "enrolments"]), which — via loadCollections —
   * read the ENTIRE students, guardians, studentGuardians, and enrolments
   * tables on every single-student page load, then filtered to one student in
   * JS. That's an O(total centre size) read for an O(1) lookup, and it gets
   * strictly worse as the centre grows even though this route only ever needs
   * one student's own data.
   */
  async loadStudentDetail(studentId: string): Promise<EduTrackDatabase> {
    const studentScope = scopeCondition("students", this.scope);
    const enrolmentScope = scopeCondition("enrolments", this.scope);
    const [studentRows, linkRows, enrolmentRows] = await Promise.all([
      this.database
        .prepare(`SELECT id, payload FROM tuition360_students WHERE id = ? AND (${studentScope.sql}) LIMIT 1`)
        .bind(studentId, ...studentScope.params)
        .all<StoredRow>(),
      this.database
        .prepare("SELECT student_id, guardian_id, is_primary, created_at FROM tuition360_student_guardians WHERE student_id = ?")
        .bind(studentId)
        .all<StudentGuardianRow>(),
      this.database
        .prepare(`SELECT id, payload FROM tuition360_enrolments WHERE student_id = ? AND (${enrolmentScope.sql})`)
        .bind(studentId, ...enrolmentScope.params)
        .all<StoredRow>(),
    ]);
    const guardianIds = linkRows.results.map((link) => link.guardian_id);
    const guardianRows = await this.rowsForValues("tuition360_guardians", "id", guardianIds);
    const candidate = {
      ...emptyDatabase(),
      students: parseRows(studentRows.results, "students"),
      guardians: parseRows(guardianRows, "guardians"),
      studentGuardians: linkRows.results.map((link) => ({
        studentId: link.student_id,
        guardianId: link.guardian_id,
        isPrimary: link.is_primary === true || link.is_primary === 1,
        createdAt: link.created_at,
      })),
      enrolments: enrolmentRows.results.map(parseEnrolment),
    };
    return isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
  }

  /**
   * Single-screening detail (GET /api/screenings/:id). Same shape of fix as
   * loadStudentDetail() above — t2-api.ts's readScreening() previously read
   * the entire assessment_sessions table (every screening AND every mid/final
   * review across the whole centre) and the entire students table via
   * loadForResources(["screenings", "students", "curricula"]) just to look up
   * one screening by id. Curriculum content stays via loadCollections since
   * it's small and bounded regardless of centre size.
   */
  async loadScreeningDetail(screeningId: string): Promise<EduTrackDatabase> {
    const sessionScope = scopeCondition("assessmentSessions", this.scope);
    const sessionRow = await this.database
      .prepare(`SELECT id, payload FROM tuition360_assessment_sessions WHERE id = ? AND (${sessionScope.sql}) LIMIT 1`)
      .bind(screeningId, ...sessionScope.params)
      .first<StoredRow>();
    const curricula = await this.loadCollections(resourceCollections("curricula"));
    if (!sessionRow) return curricula;
    const studentId = stringField(parseRows([sessionRow], "assessmentSessions")[0] ?? {}, "studentId");
    const studentScope = scopeCondition("students", this.scope);
    const studentRow = studentId
      ? await this.database
        .prepare(`SELECT id, payload FROM tuition360_students WHERE id = ? AND (${studentScope.sql}) LIMIT 1`)
        .bind(studentId, ...studentScope.params)
        .first<StoredRow>()
      : null;
    const candidate = {
      ...curricula,
      assessmentSessions: parseRows([sessionRow], "assessmentSessions"),
      students: studentRow ? parseRows([studentRow], "students") : [],
    };
    return isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
  }

  /**
   * Single-enrolment detail (GET /api/enrolments/:id). Same shape of fix as
   * loadStudentDetail() above — t1-api.ts's readEnrolment() previously read
   * the entire enrolments table via loadForResources(["enrolments"]) to find
   * one row by id.
   */
  async loadEnrolmentById(enrolmentId: string): Promise<Enrolment | null> {
    const enrolmentScope = scopeCondition("enrolments", this.scope);
    const row = await this.database
      .prepare(`SELECT id, payload FROM tuition360_enrolments WHERE id = ? AND (${enrolmentScope.sql}) LIMIT 1`)
      .bind(enrolmentId, ...enrolmentScope.params)
      .first<StoredRow>();
    return row ? parseEnrolment(row) : null;
  }

  /**
   * Paginated, searchable students list for GET /api/students/list (backs
   * StudentsView's table). Unlike GET /api/students — which stays a full
   * snapshot because the client-side duplicate-name/DOB guard and several
   * cross-student views (dashboard stats, the screening queue/picker) need
   * the complete roster — this loads only the requested page's own rows,
   * plus exactly the related records (enrolments, lesson sessions, reviews,
   * report versions, take-home notes, activity) needed to run the existing
   * `buildStudentRows` selector against that bounded slice, so the list
   * view's row logic (programme label, stage, progress, latest activity)
   * stays byte-for-byte the same code as before — only the data volume
   * feeding it shrinks from "every student" to "this page's students".
   */
  async listStudentsPage(params: {
    readonly cursor: PageCursor | null;
    readonly limit: number;
    readonly q: string | null;
    readonly status: string | null;
  }): Promise<Readonly<{ readonly database: EduTrackDatabase; readonly studentIds: readonly string[]; readonly nextCursor: PageCursor | null; readonly total: number }>> {
    const studentScope = scopeCondition("students", this.scope);
    const conditions: string[] = [`(${studentScope.sql})`];
    const args: SqlValue[] = [...studentScope.params];
    if (params.status) {
      conditions.push("status = ?");
      args.push(params.status);
    }
    if (params.q) {
      conditions.push("(json_extract(payload, '$.name') LIKE ? OR id LIKE ?)");
      const like = `%${params.q}%`;
      args.push(like, like);
    }
    const whereBase = conditions.join(" AND ");
    const totalRow = await this.database
      .prepare(`SELECT COUNT(*) AS count FROM tuition360_students WHERE ${whereBase}`)
      .bind(...args)
      .first<{ count: number }>();
    const cursorClause = params.cursor
      ? " AND (json_extract(payload, '$.name') > ? OR (json_extract(payload, '$.name') = ? AND id > ?))"
      : "";
    const cursorArgs = params.cursor ? [params.cursor.sortKey, params.cursor.sortKey, params.cursor.id] : [];
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_students WHERE ${whereBase}${cursorClause} ORDER BY json_extract(payload, '$.name') ASC, id ASC LIMIT ?`)
      .bind(...args, ...cursorArgs, params.limit + 1)
      .all<StoredRow>();
    const hasMore = rows.results.length > params.limit;
    const pageRows = hasMore ? rows.results.slice(0, params.limit) : rows.results;
    const students = parseRows(pageRows, "students");
    const studentIds = students.map((student) => student.id);
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && lastRow
      ? { sortKey: nameFromPayload(lastRow.payload), id: lastRow.id ?? "" }
      : null;

    const [linkRows, enrolmentRows, reviewRows, reportRows, noteRows, activityRows, curricula] = await Promise.all([
      studentIds.length === 0 ? Promise.resolve<readonly StudentGuardianRow[]>([]) : this.database
        .prepare(`SELECT student_id, guardian_id, is_primary, created_at FROM tuition360_student_guardians WHERE student_id IN (${studentIds.map(() => "?").join(", ")})`)
        .bind(...studentIds)
        .all<StudentGuardianRow>()
        .then((result) => result.results),
      this.rowsForValues("tuition360_enrolments", "student_id", studentIds),
      this.rowsForValues("tuition360_reviews", "student_id", studentIds),
      this.rowsForValues("tuition360_report_versions", "student_id", studentIds),
      this.rowsForValues("tuition360_take_home_notes", "student_id", studentIds),
      studentIds.length === 0 ? Promise.resolve<readonly StoredRow[]>([]) : this.database
        .prepare(`SELECT id, payload FROM tuition360_activity_records WHERE student_id IN (${studentIds.map(() => "?").join(", ")}) ORDER BY json_extract(payload, '$.occurredAt') DESC, id DESC`)
        .bind(...studentIds)
        .all<StoredRow>()
        .then((result) => result.results),
      this.loadCollections(resourceCollections("curricula")),
    ]);
    const enrolments = enrolmentRows.map(parseEnrolment);
    const enrolmentIds = enrolments.map((enrolment) => enrolment.id);
    const resolvedGuardianIds = [...new Set(linkRows.map((link) => link.guardian_id))];
    const [lessonRows, assessmentSessionRows, guardianRows] = await Promise.all([
      enrolmentIds.length === 0 ? Promise.resolve<readonly StoredRow[]>([]) : this.rowsForValues("tuition360_lesson_sessions", "enrolment_id", enrolmentIds),
      studentIds.length === 0 ? Promise.resolve<readonly StoredRow[]>([]) : this.rowsForValues("tuition360_assessment_sessions", "student_id", studentIds),
      this.rowsForValues("tuition360_guardians", "id", resolvedGuardianIds),
    ]);

    const candidate = {
      ...curricula,
      students,
      guardians: parseRows(guardianRows, "guardians"),
      studentGuardians: linkRows.map((link) => ({
        studentId: link.student_id,
        guardianId: link.guardian_id,
        isPrimary: link.is_primary === true || link.is_primary === 1,
        createdAt: link.created_at,
      })),
      enrolments,
      lessonSessions: lessonRows.map(parseLessonSession),
      assessmentSessions: parseRows(assessmentSessionRows, "assessmentSessions"),
      reviews: parseRows(reviewRows, "reviews"),
      reportVersions: parseRows(reportRows, "reportVersions"),
      takeHomeNotes: parseRows(noteRows, "takeHomeNotes"),
      activityRecords: parseRows(activityRows, "activityRecords"),
    };
    const database = isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
    return { database, studentIds, nextCursor, total: totalRow?.count ?? 0 };
  }

  /**
   * Backs GET /api/students/exists — a single indexed-cost existence check
   * the "Add student" form calls before submitting, so duplicate detection
   * stays authoritative even though the client no longer holds every
   * student in memory to check against locally. Additive only: the
   * existing client-side optimistic check in edu-track-service.ts is left
   * exactly as it was (it still runs against whatever's locally loaded) —
   * this is a new, independent, real check, not a replacement wired into
   * the mutation/reconciliation path.
   */
  async studentNameDobExists(name: string, dateOfBirth: string, excludeId: string | null): Promise<boolean> {
    const studentScope = scopeCondition("students", this.scope);
    const excludeClause = excludeId ? " AND id != ?" : "";
    const row = await this.database
      .prepare(`SELECT 1 FROM tuition360_students WHERE (${studentScope.sql}) AND lower(json_extract(payload, '$.name')) = lower(?) AND json_extract(payload, '$.dateOfBirth') = ?${excludeClause} LIMIT 1`)
      .bind(...studentScope.params, name, dateOfBirth, ...(excludeId ? [excludeId] : []))
      .first();
    return row !== null;
  }

  /**
   * Paginated, searchable reviews list for GET /api/reviews/list (backs
   * ReviewsIndexView's table) — same split as listStudentsPage: GET /api/reviews
   * (readResource("reviews")) stays a full snapshot because review mutations
   * carry a whole-resource revision counter that the client's optimistic-
   * concurrency checks depend on, so it can't be narrowed to a page without
   * changing that contract. This endpoint loads only the requested page's own
   * review rows, ordered by their due-after-lesson milestone (always present,
   * unlike the optional timestamp fields) with id as the tiebreaker, plus
   * every other review/lesson/assessment-session record belonging to the same
   * enrolments — not just the ones on this page — because buildReviewRows'
   * "ready" flag runs getEnrolmentProgress, which needs an enrolment's
   * complete review/lesson history to compute correctly, not a slice of it.
   */
  async listReviewsPage(params: {
    readonly cursor: PageCursor | null;
    readonly limit: number;
    readonly q: string | null;
    readonly kind: "mid_review" | "final_review" | null;
  }): Promise<Readonly<{ readonly database: EduTrackDatabase; readonly reviewIds: readonly string[]; readonly nextCursor: PageCursor | null; readonly total: number }>> {
    const reviewScope = scopeCondition("reviews", this.scope);
    const conditions: string[] = [`(${reviewScope.sql})`];
    const args: SqlValue[] = [...reviewScope.params];
    if (params.kind) {
      conditions.push("json_extract(payload, '$.kind') = ?");
      args.push(params.kind);
    }
    if (params.q) {
      conditions.push("(student_id LIKE ? OR id LIKE ?)");
      const like = `%${params.q}%`;
      args.push(like, like);
    }
    const whereBase = conditions.join(" AND ");
    const totalRow = await this.database
      .prepare(`SELECT COUNT(*) AS count FROM tuition360_reviews WHERE ${whereBase}`)
      .bind(...args)
      .first<{ count: number }>();
    const sortExpr = "CAST(json_extract(payload, '$.dueAfterLessonOrder') AS INTEGER)";
    const cursorClause = params.cursor
      ? ` AND (${sortExpr} > CAST(? AS INTEGER) OR (${sortExpr} = CAST(? AS INTEGER) AND id > ?))`
      : "";
    const cursorArgs = params.cursor ? [params.cursor.sortKey, params.cursor.sortKey, params.cursor.id] : [];
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_reviews WHERE ${whereBase}${cursorClause} ORDER BY ${sortExpr} ASC, id ASC LIMIT ?`)
      .bind(...args, ...cursorArgs, params.limit + 1)
      .all<StoredRow>();
    const hasMore = rows.results.length > params.limit;
    const pageRows = hasMore ? rows.results.slice(0, params.limit) : rows.results;
    const reviewIds = pageRows.map((row) => row.id ?? "");
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && lastRow
      ? { sortKey: String(numberFromPayload(lastRow.payload, "dueAfterLessonOrder")), id: lastRow.id ?? "" }
      : null;

    const reviewsThisPage = parseRows(pageRows, "reviews") as unknown as readonly Review[];
    const enrolmentIds = [...new Set(reviewsThisPage.map((review) => review.enrolmentId))];
    const studentIds = [...new Set(reviewsThisPage.map((review) => review.studentId))];
    const [enrolmentRows, studentRows, allReviewRows, reportRows, curricula] = await Promise.all([
      this.rowsForValues("tuition360_enrolments", "id", enrolmentIds),
      this.rowsForValues("tuition360_students", "id", studentIds),
      this.rowsForValues("tuition360_reviews", "enrolment_id", enrolmentIds),
      this.rowsForValues("tuition360_report_versions", "enrolment_id", enrolmentIds),
      this.loadCollections(resourceCollections("curricula")),
    ]);
    const [lessonRows, assessmentSessionRows] = await Promise.all([
      this.rowsForValues("tuition360_lesson_sessions", "enrolment_id", enrolmentIds),
      this.rowsForValues("tuition360_assessment_sessions", "student_id", studentIds),
    ]);
    const candidate = {
      ...curricula,
      students: parseRows(studentRows, "students"),
      enrolments: enrolmentRows.map(parseEnrolment),
      lessonSessions: lessonRows.map(parseLessonSession),
      assessmentSessions: parseRows(assessmentSessionRows, "assessmentSessions"),
      reviews: parseRows(allReviewRows, "reviews"),
      reportVersions: parseRows(reportRows, "reportVersions"),
    };
    const database = isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
    return { database, reviewIds, nextCursor, total: totalRow?.count ?? 0 };
  }

  /**
   * Paginated, searchable reports list for GET /api/reports/list (backs
   * ReportsIndexView's table). GET /api/reports stays a full snapshot for the
   * same whole-resource-revision reason as reviews above. Ordered newest
   * first by publishedAt (matches the existing client-side sort), id as
   * tiebreaker. Only the page's own students and parent decisions are needed
   * — unlike reviews, report rows don't recompute cohort-wide progress.
   */
  async listReportsPage(params: {
    readonly cursor: PageCursor | null;
    readonly limit: number;
    readonly q: string | null;
    readonly displayType: string | null;
  }): Promise<Readonly<{ readonly database: EduTrackDatabase; readonly reportIds: readonly string[]; readonly nextCursor: PageCursor | null; readonly total: number }>> {
    const reportScope = scopeCondition("reportVersions", this.scope);
    const conditions: string[] = [`(${reportScope.sql})`];
    const args: SqlValue[] = [...reportScope.params];
    if (params.displayType) {
      conditions.push("json_extract(payload, '$.displayType') = ?");
      args.push(params.displayType);
    }
    if (params.q) {
      conditions.push("(student_id LIKE ? OR id LIKE ? OR json_extract(payload, '$.displayType') LIKE ?)");
      const like = `%${params.q}%`;
      args.push(like, like, like);
    }
    const whereBase = conditions.join(" AND ");
    const totalRow = await this.database
      .prepare(`SELECT COUNT(*) AS count FROM tuition360_report_versions WHERE ${whereBase}`)
      .bind(...args)
      .first<{ count: number }>();
    const sortExpr = "json_extract(payload, '$.publishedAt')";
    const cursorClause = params.cursor
      ? ` AND (${sortExpr} < ? OR (${sortExpr} = ? AND id < ?))`
      : "";
    const cursorArgs = params.cursor ? [params.cursor.sortKey, params.cursor.sortKey, params.cursor.id] : [];
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_report_versions WHERE ${whereBase}${cursorClause} ORDER BY ${sortExpr} DESC, id DESC LIMIT ?`)
      .bind(...args, ...cursorArgs, params.limit + 1)
      .all<StoredRow>();
    const hasMore = rows.results.length > params.limit;
    const pageRows = hasMore ? rows.results.slice(0, params.limit) : rows.results;
    const reportIds = pageRows.map((row) => row.id ?? "");
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && lastRow
      ? { sortKey: stringFromPayload(lastRow.payload, "publishedAt"), id: lastRow.id ?? "" }
      : null;

    const reports = parseRows(pageRows, "reportVersions") as unknown as readonly ReportVersion[];
    const reportVersionIds = reports.map((report) => report.id);
    const studentIds = [...new Set(reports.map((report) => report.studentId))];
    const [studentRows, decisionRows] = await Promise.all([
      this.rowsForValues("tuition360_students", "id", studentIds),
      this.rowsForValues("tuition360_parent_decisions", "report_version_id", reportVersionIds),
    ]);
    const candidate = {
      ...emptyDatabase(),
      students: parseRows(studentRows, "students"),
      reportVersions: reports,
      parentDecisions: parseRows(decisionRows, "parentDecisions"),
    };
    const database = isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
    return { database, reportIds, nextCursor, total: totalRow?.count ?? 0 };
  }

  /**
   * Paginated, searchable lessons list for GET /api/lessons/list (backs
   * LessonsView's table) — the highest-growth remaining unbounded resource
   * (one row per lesson per enrolment, every week, forever). GET /api/lessons
   * stays a full snapshot for the same whole-resource-revision reason as
   * reviews/reports above. Ordered by lessonOrder ascending (matches the
   * existing client-side sort), id as tiebreaker.
   */
  async listLessonsPage(params: {
    readonly cursor: PageCursor | null;
    readonly limit: number;
    readonly q: string | null;
    readonly status: string | null;
  }): Promise<Readonly<{ readonly database: EduTrackDatabase; readonly lessonIds: readonly string[]; readonly nextCursor: PageCursor | null; readonly total: number }>> {
    const lessonScope = scopeCondition("lessonSessions", this.scope);
    const conditions: string[] = [`(${lessonScope.sql})`];
    const args: SqlValue[] = [...lessonScope.params];
    if (params.status) {
      conditions.push("status = ?");
      args.push(params.status);
    }
    if (params.q) {
      conditions.push("(student_id LIKE ? OR id LIKE ? OR json_extract(payload, '$.title') LIKE ?)");
      const like = `%${params.q}%`;
      args.push(like, like, like);
    }
    const whereBase = conditions.join(" AND ");
    const totalRow = await this.database
      .prepare(`SELECT COUNT(*) AS count FROM tuition360_lesson_sessions WHERE ${whereBase}`)
      .bind(...args)
      .first<{ count: number }>();
    const sortExpr = "CAST(json_extract(payload, '$.lessonOrder') AS INTEGER)";
    const cursorClause = params.cursor
      ? ` AND (${sortExpr} > CAST(? AS INTEGER) OR (${sortExpr} = CAST(? AS INTEGER) AND id > ?))`
      : "";
    const cursorArgs = params.cursor ? [params.cursor.sortKey, params.cursor.sortKey, params.cursor.id] : [];
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_lesson_sessions WHERE ${whereBase}${cursorClause} ORDER BY ${sortExpr} ASC, id ASC LIMIT ?`)
      .bind(...args, ...cursorArgs, params.limit + 1)
      .all<StoredRow>();
    const hasMore = rows.results.length > params.limit;
    const pageRows = hasMore ? rows.results.slice(0, params.limit) : rows.results;
    const lessonIds = pageRows.map((row) => row.id ?? "");
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && lastRow
      ? { sortKey: String(numberFromPayload(lastRow.payload, "lessonOrder")), id: lastRow.id ?? "" }
      : null;

    const sessions = pageRows.map(parseLessonSession);
    const enrolmentIds = [...new Set(sessions.map((session) => session.enrolmentId))];
    const studentIds = [...new Set(sessions.map((session) => session.studentId))];
    const [studentRows, enrolmentRows] = await Promise.all([
      this.rowsForValues("tuition360_students", "id", studentIds),
      this.rowsForValues("tuition360_enrolments", "id", enrolmentIds),
    ]);
    const curricula = await this.loadCollections(resourceCollections("curricula"));
    const candidate = {
      ...curricula,
      students: parseRows(studentRows, "students"),
      enrolments: enrolmentRows.map(parseEnrolment),
      lessonSessions: sessions,
    };
    const database = isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
    return { database, lessonIds, nextCursor, total: totalRow?.count ?? 0 };
  }

  async getReviewBundle(reviewId: string): Promise<Readonly<{ review: Review; assessmentSession: AssessmentSession | null; report: ReportVersion | null }> | null> {
    const reviewScope = scopeCondition("reviews", this.scope);
    const reviewRow = await this.database
      .prepare(`SELECT id, payload FROM tuition360_reviews WHERE id = ? AND (${reviewScope.sql}) LIMIT 1`)
      .bind(reviewId, ...reviewScope.params)
      .first<StoredRow>();
    if (!reviewRow) return null;
    const reviewEntity = parseRows([reviewRow], "reviews")[0];
    if (!reviewEntity) throw new D1PayloadIntegrityError("reviews", reviewId);
    const reviewCandidate = { ...emptyDatabase(), reviews: [reviewEntity] };
    if (!isEduTrackDatabase(reviewCandidate)) throw new D1PayloadIntegrityError("reviews", reviewId);
    const review = reviewCandidate.reviews[0];
    if (!review) throw new D1PayloadIntegrityError("reviews", reviewId);
    const [sessionRow, reportRow] = await Promise.all([
      review.sessionId
        ? (() => {
          const sessionScope = scopeCondition("assessmentSessions", this.scope);
          return this.database
            .prepare(`SELECT id, payload FROM tuition360_assessment_sessions WHERE id = ? AND (${sessionScope.sql}) LIMIT 1`)
            .bind(review.sessionId, ...sessionScope.params)
            .first<StoredRow>();
        })()
        : Promise.resolve(null),
      review.reportVersionId
        ? (() => {
          const reportScope = scopeCondition("reportVersions", this.scope);
          return this.database
            .prepare(`SELECT id, payload FROM tuition360_report_versions WHERE id = ? AND (${reportScope.sql}) LIMIT 1`)
            .bind(review.reportVersionId, ...reportScope.params)
            .first<StoredRow>();
        })()
        : Promise.resolve(null),
    ]);
    const candidate = {
      ...emptyDatabase(),
      assessmentSessions: sessionRow ? parseRows([sessionRow], "assessmentSessions") : [],
      reviews: [review],
      reportVersions: reportRow ? parseRows([reportRow], "reportVersions") : [],
    };
    if (!isEduTrackDatabase(candidate)) throw new D1PayloadIntegrityError("reviews", reviewId);
    const validatedReview = candidate.reviews[0];
    if (!validatedReview) throw new D1PayloadIntegrityError("reviews", reviewId);
    return {
      review: validatedReview,
      assessmentSession: candidate.assessmentSessions[0] ?? null,
      report: candidate.reportVersions[0] ?? null,
    };
  }

  async loadLessonCommandSnapshot(enrolmentId: string): Promise<EduTrackDatabase> {
    const enrolmentScope = scopeCondition("enrolments", this.scope);
    const enrolmentRow = await this.database
      .prepare(`SELECT id, payload FROM tuition360_enrolments WHERE id = ? AND (${enrolmentScope.sql}) LIMIT 1`)
      .bind(enrolmentId, ...enrolmentScope.params)
      .first<StoredRow>();
    if (!enrolmentRow) return emptyDatabase();
    const enrolment = parseEnrolment(enrolmentRow);
    const [versionRow, templateRows, lessonRows, reviewRows, activityRows] = await Promise.all([
      this.database
        .prepare("SELECT id, payload FROM tuition360_curriculum_versions WHERE id = ? LIMIT 1")
        .bind(enrolment.curriculumVersionId)
        .first<StoredRow>(),
      this.database
        .prepare("SELECT id, payload FROM tuition360_lesson_templates WHERE curriculum_version_id = ? ORDER BY json_extract(payload, '$.order'), id")
        .bind(enrolment.curriculumVersionId)
        .all<StoredRow>(),
      this.database
        .prepare("SELECT id, payload FROM tuition360_lesson_sessions WHERE enrolment_id = ? ORDER BY json_extract(payload, '$.lessonOrder'), id")
        .bind(enrolmentId)
        .all<StoredRow>(),
      // startEnrolment() checks for existing reviews to decide whether it needs
      // to scaffold them — without this, the snapshot would always look
      // review-less and it would re-scaffold duplicates on every call.
      this.database
        .prepare("SELECT id, payload FROM tuition360_reviews WHERE enrolment_id = ?")
        .bind(enrolmentId)
        .all<StoredRow>(),
      this.database
        .prepare(`SELECT id, payload FROM tuition360_activity_records
          WHERE entity_id = ? OR entity_id IN (
            SELECT id FROM tuition360_lesson_sessions WHERE enrolment_id = ?
          )`)
        .bind(enrolmentId, enrolmentId)
        .all<StoredRow>(),
    ]);
    // E1 (next-version-local/provisional): startEnrolment's assertEnrolmentCanStartDelivery
    // guard needs the predecessor's row (specifically its `status`) to evaluate
    // canStartDelivery for a progression enrolment — this snapshot otherwise
    // contains only the enrolment being started.
    const predecessorId = enrolment.predecessorEnrolmentId ?? null;
    const predecessorRow = predecessorId
      ? await this.database.prepare("SELECT id, payload FROM tuition360_enrolments WHERE id = ? LIMIT 1").bind(predecessorId).first<StoredRow>()
      : null;
    const candidate = {
      ...emptyDatabase(),
      enrolments: predecessorRow ? [enrolment, parseEnrolment(predecessorRow)] : [enrolment],
      curriculumVersions: versionRow ? [parseCurriculumVersion(versionRow)] : [],
      lessonTemplates: templateRows.results.map(parseLessonTemplate),
      lessonSessions: lessonRows.results.map(parseLessonSession),
      reviews: parseRows(reviewRows.results, "reviews"),
      activityRecords: activityRows.results.map(parseActivityRecord),
    };
    return isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
  }

  async loadTakeHomeCommandSnapshot(lessonSessionId: string): Promise<EduTrackDatabase> {
    const lessonScope = scopeCondition("lessonSessions", this.scope);
    const lessonRow = await this.database
      .prepare(`SELECT id, payload FROM tuition360_lesson_sessions WHERE id = ? AND (${lessonScope.sql}) LIMIT 1`)
      .bind(lessonSessionId, ...lessonScope.params)
      .first<StoredRow>();
    if (!lessonRow) return emptyDatabase();
    const lesson = parseLessonSession(lessonRow);
    const [enrolmentRow, templateRow, noteRows, activityRows] = await Promise.all([
      this.database
        .prepare("SELECT id, payload FROM tuition360_enrolments WHERE id = ? LIMIT 1")
        .bind(lesson.enrolmentId)
        .first<StoredRow>(),
      this.database
        .prepare("SELECT id, payload FROM tuition360_lesson_templates WHERE id = ? LIMIT 1")
        .bind(lesson.lessonTemplateId)
        .first<StoredRow>(),
      this.database
        .prepare("SELECT id, payload FROM tuition360_take_home_notes WHERE lesson_session_id = ?")
        .bind(lessonSessionId)
        .all<StoredRow>(),
      this.database
        .prepare("SELECT id, payload FROM tuition360_activity_records WHERE entity_id = ?")
        .bind(lessonSessionId)
        .all<StoredRow>(),
    ]);
    if (!enrolmentRow) return emptyDatabase();
    return {
      ...emptyDatabase(),
      enrolments: [parseEnrolment(enrolmentRow)],
      lessonTemplates: templateRow ? [parseLessonTemplate(templateRow)] : [],
      lessonSessions: [lesson],
      takeHomeNotes: noteRows.results.map(parseTakeHomeNote),
      activityRecords: activityRows.results.map(parseActivityRecord),
    };
  }

  async loadStudentProgressSnapshot(studentId: string): Promise<EduTrackDatabase> {
    const studentScope = scopeCondition("students", this.scope);
    const enrolmentScope = scopeCondition("enrolments", this.scope);
    const [studentRows, enrolmentRows] = await Promise.all([
      this.database
        .prepare(`SELECT id, payload FROM tuition360_students WHERE id = ? AND (${studentScope.sql}) LIMIT 1`)
        .bind(studentId, ...studentScope.params)
        .all<StoredRow>(),
      this.database
        .prepare(`SELECT id, payload FROM tuition360_enrolments WHERE student_id = ? AND (${enrolmentScope.sql}) ORDER BY json_extract(payload, '$.createdAt'), id`)
        .bind(studentId, ...enrolmentScope.params)
        .all<StoredRow>(),
    ]);
    const enrolments = enrolmentRows.results.map(parseEnrolment);
    return this.loadProgressSnapshot(studentId, studentRows.results, enrolments);
  }

  async loadEnrolmentProgressSnapshot(enrolmentId: string): Promise<EduTrackDatabase> {
    const enrolmentScope = scopeCondition("enrolments", this.scope);
    const enrolmentRow = await this.database
      .prepare(`SELECT id, payload FROM tuition360_enrolments WHERE id = ? AND (${enrolmentScope.sql}) LIMIT 1`)
      .bind(enrolmentId, ...enrolmentScope.params)
      .first<StoredRow>();
    if (!enrolmentRow) return emptyDatabase();
    const enrolment = parseEnrolment(enrolmentRow);
    const studentRow = await this.database
      .prepare("SELECT id, payload FROM tuition360_students WHERE id = ? LIMIT 1")
      .bind(enrolment.studentId)
      .first<StoredRow>();
    return this.loadProgressSnapshot(enrolment.studentId, studentRow ? [studentRow] : [], [enrolment]);
  }

  private async loadProgressSnapshot(
    studentId: string,
    studentRows: readonly StoredRow[],
    enrolments: readonly Enrolment[],
  ): Promise<EduTrackDatabase> {
    const enrolmentIds = enrolments.map((enrolment) => enrolment.id);
    const curriculumVersionIds = enrolments.map((enrolment) => enrolment.curriculumVersionId);
    const [versionRows, lessonRows, noteRows, screeningRows, reviewRows, reportRows, activityRows] = await Promise.all([
      this.rowsForValues("tuition360_curriculum_versions", "id", curriculumVersionIds),
      this.rowsForValues("tuition360_lesson_sessions", "enrolment_id", enrolmentIds, "json_extract(payload, '$.lessonOrder'), id"),
      this.rowsForValues("tuition360_take_home_notes", "enrolment_id", enrolmentIds, "json_extract(payload, '$.createdAt') DESC, id"),
      this.rowsForValues("tuition360_assessment_sessions", "student_id", [studentId]),
      this.rowsForValues("tuition360_reviews", "enrolment_id", enrolmentIds),
      this.rowsForValues("tuition360_report_versions", "enrolment_id", enrolmentIds),
      this.rowsForValues("tuition360_activity_records", "student_id", [studentId], "json_extract(payload, '$.occurredAt') DESC, id"),
    ]);
    const versions = versionRows.map(parseCurriculumVersion);
    const definitionIds = versions.map((version) => version.definitionId);
    const lessonTemplateRows = await this.rowsForValues("tuition360_lesson_templates", "curriculum_version_id", curriculumVersionIds, "json_extract(payload, '$.order'), id");
    const definitionRows = await this.rowsForValues("tuition360_curriculum_definitions", "id", definitionIds);
    const candidate = {
      ...emptyDatabase(),
      students: parseRows(studentRows, "students"),
      curriculumDefinitions: parseRows(definitionRows, "curriculumDefinitions"),
      curriculumVersions: versions,
      lessonTemplates: lessonTemplateRows.map(parseLessonTemplate),
      enrolments,
      lessonSessions: lessonRows.map(parseLessonSession),
      takeHomeNotes: noteRows.map(parseTakeHomeNote),
      assessmentSessions: parseRows(screeningRows, "assessmentSessions"),
      reviews: parseRows(reviewRows, "reviews"),
      reportVersions: parseRows(reportRows, "reportVersions"),
      activityRecords: parseRows(activityRows, "activityRecords"),
    };
    return isEduTrackDatabase(candidate) ? candidate : emptyDatabase();
  }

  private async rowsForValues(
    table: string,
    column: string,
    values: readonly string[],
    orderBy?: string,
  ): Promise<readonly StoredRow[]> {
    if (values.length === 0) return [];
    const placeholders = values.map(() => "?").join(", ");
    const ordering = orderBy ? ` ORDER BY ${orderBy}` : "";
    const rows = await this.database
      .prepare(`SELECT id, payload FROM ${table} WHERE ${column} IN (${placeholders})${ordering}`)
      .bind(...values)
      .all<StoredRow>();
    return rows.results;
  }

  async getTakeHomeNote(id: string): Promise<TakeHomeNote | null> {
    const { sql, params } = scopeCondition("takeHomeNotes", this.scope);
    const row = await this.database
      .prepare(`SELECT id, payload FROM tuition360_take_home_notes WHERE id = ? AND (${sql}) LIMIT 1`)
      .bind(id, ...params)
      .first<StoredRow>();
    return row ? parseTakeHomeNote(row) : null;
  }

  async listTakeHomeNotes(): Promise<readonly TakeHomeNote[]> {
    const { sql, params } = scopeCondition("takeHomeNotes", this.scope);
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_take_home_notes WHERE ${sql} ORDER BY created_at DESC, id`)
      .bind(...params)
      .all<StoredRow>();
    return rows.results.map(parseTakeHomeNote);
  }

  async persistTakeHomeMutation(
    mutation: Tuition360TakeHomeMutation,
    auditStatements: readonly Tuition360D1Statement[],
  ): Promise<ReadonlyMap<Tuition360Resource, number> | null> {
    if (auditStatements.length === 0) throw new Error("Take-home mutation requires an audit statement");
    const assignmentRevision = await this.readRevision("assignments");
    if (assignmentRevision !== mutation.expectedAssignmentRevision) return null;
    const sourceLessonScope = scopeCondition("lessonSessions", this.scope);
    const sourceLessonRow = await this.database
      .prepare(`SELECT id, payload FROM tuition360_lesson_sessions WHERE id = ? AND (${sourceLessonScope.sql}) LIMIT 1`)
      .bind(mutation.note.lessonSessionId, ...sourceLessonScope.params)
      .first<StoredRow>();
    if (!sourceLessonRow) throw new InvalidDomainTransitionError("take_home_lesson_missing");
    const sourceLesson = parseLessonSession(sourceLessonRow);
    const sourceEnrolmentRow = await this.database
      .prepare("SELECT id, payload FROM tuition360_enrolments WHERE id = ? LIMIT 1")
      .bind(sourceLesson.enrolmentId)
      .first<StoredRow>();
    if (!sourceEnrolmentRow) throw new InvalidDomainTransitionError("take_home_enrolment_missing");
    const sourceEnrolment = parseEnrolment(sourceEnrolmentRow);
    const sourceTemplateRow = await this.database
      .prepare("SELECT id, payload FROM tuition360_lesson_templates WHERE id = ? LIMIT 1")
      .bind(sourceLesson.lessonTemplateId)
      .first<StoredRow>();
    const sourceError = takeHomeNoteSourceReferenceError(sourceEnrolment, sourceLesson, sourceTemplateRow ? parseLessonTemplate(sourceTemplateRow) : null);
    if (sourceError
      || mutation.note.studentId !== sourceLesson.studentId
      || mutation.note.enrolmentId !== sourceLesson.enrolmentId) {
      throw new InvalidDomainTransitionError("take_home_reference");
    }
    const staff = await this.database
      .prepare("SELECT id FROM tuition360_staff_users WHERE id = ? LIMIT 1")
      .bind(mutation.note.authorStaffId)
      .first<{ readonly id: string }>();
    if (!staff) throw new InvalidDomainTransitionError("take_home_actor_missing");
    const existingRow = await this.database
      .prepare("SELECT id, payload FROM tuition360_take_home_notes WHERE id = ? LIMIT 1")
      .bind(mutation.note.id)
      .first<StoredRow>();
    const existing = existingRow ? parseTakeHomeNote(existingRow) : null;
    const transitionError = takeHomeNoteTransitionError(existing, mutation.note);
    if (transitionError) throw new InvalidDomainTransitionError("take_home_transition_invalid");

    const activityIds = [...new Set(mutation.activityRecords.map((record) => record.id))];
    const currentActivityRows = activityIds.length === 0
      ? { results: [] as StoredRow[] }
      : await this.database
        .prepare(`SELECT id, payload FROM tuition360_activity_records WHERE id IN (${activityIds.map(() => "?").join(", ")})`)
        .bind(...activityIds)
        .all<StoredRow>();
    const currentActivities = new Map(currentActivityRows.results.map((row) => {
      const activityRecord = parseActivityRecord(row);
      return [activityRecord.id, activityRecord] as const;
    }));
    const newActivities = mutation.activityRecords.filter((record) => {
      const current = currentActivities.get(record.id);
      if (current && JSON.stringify(current) !== JSON.stringify(record)) throw new InvalidDomainTransitionError("activity_history_changed");
      return !current;
    });
    const now = new Date().toISOString();
    const statements: D1Statement[] = [
      ...this.revisionStatements("assignments", mutation.expectedAssignmentRevision, assignmentRevision + 1, now),
      insertTakeHomeNoteStatement(this.database, mutation.note),
      ...newActivities.map((record) => insertEntityStatement(this.database, "activityRecords", record, now, null)),
      ...auditStatements,
    ];
    const results = await this.database.batch(statements);
    if (results.some((result) => !result.success)) throw new Error("Tuition360 take-home persistence failed");
    return new Map([["assignments", assignmentRevision + 1]]);
  }

  async persistReviewMutation(
    mutation: Tuition360ReviewMutation,
    auditStatements: readonly Tuition360D1Statement[],
  ): Promise<ReadonlyMap<Tuition360Resource, number> | null> {
    if (auditStatements.length === 0) throw new Error("Review mutation requires an audit statement");
    const changedResources: Tuition360Resource[] = ["reviews"];
    if (mutation.report || mutation.supersededReport) changedResources.push("reports");
    if (mutation.enrolment) changedResources.push("enrolments");
    const revisionEntries = await Promise.all(changedResources.map(async (resource) => [resource, await this.readRevision(resource)] as const));
    const currentRevisions = new Map(revisionEntries);
    if (changedResources.some((resource) => currentRevisions.get(resource) !== mutation.expectedRevisions.get(resource))) return null;

    const before = await this.load();
    const enrolmentColumns = mutation.enrolment
      ? await this.tableColumns("tuition360_enrolments")
      : new Set<string>();
    const currentReview = before.reviews.find((item) => item.id === mutation.review.id);
    const currentEnrolment = before.enrolments.find((item) => item.id === mutation.review.enrolmentId);
    if (!currentReview || !currentEnrolment) throw new InvalidDomainTransitionError("review_reference");
    if (currentEnrolment.studentId !== mutation.review.studentId || mutation.review.curriculumVersionId !== currentEnrolment.curriculumVersionId) {
      throw new InvalidDomainTransitionError("review_ownership");
    }
    if (mutation.review.reviewerId !== currentEnrolment.teacherId || !before.staffUsers.some((staff) => staff.id === mutation.review.reviewerId)) {
      throw new InvalidDomainTransitionError("review_reviewer");
    }
    if ((currentReview.revision ?? 1) + 1 !== (mutation.review.revision ?? 1)) throw new InvalidDomainTransitionError("review_revision");
    if (mutation.review.status === "completed") {
      if (currentReview.status !== "in_progress") throw new InvalidDomainTransitionError("review_completion_requires_in_progress");
      if (currentEnrolment.status !== "in_progress") throw new InvalidDomainTransitionError("review_enrolment_not_in_progress");
    } else if (mutation.review.status === "in_progress") {
      if (currentReview.status === "completed") throw new InvalidDomainTransitionError("review_completed_immutable");
      if (currentReview.status !== "scheduled" && currentReview.status !== "due" && currentReview.status !== "in_progress") {
        throw new InvalidDomainTransitionError("review_lifecycle_invalid");
      }
    } else {
      throw new InvalidDomainTransitionError("review_lifecycle_invalid");
    }
    if (currentReview.sessionId !== null && mutation.review.sessionId !== currentReview.sessionId) {
      throw new InvalidDomainTransitionError("review_session_reference");
    }
    const currentSession = before.assessmentSessions.find((item) => item.id === mutation.assessmentSession.id);
    if (currentSession && (currentSession.studentId !== mutation.review.studentId || currentSession.enrolmentId !== mutation.review.enrolmentId || currentSession.kind !== mutation.review.kind)) {
      throw new InvalidDomainTransitionError("review_session_reference");
    }
    if (!currentSession && (currentReview.sessionId !== null || mutation.review.sessionId !== mutation.assessmentSession.id)) {
      throw new InvalidDomainTransitionError("review_session_reference");
    }
    if (currentSession && currentSession.status === "completed" && JSON.stringify(currentSession) !== JSON.stringify(mutation.assessmentSession)) {
      throw new InvalidDomainTransitionError("review_session_final_state_invalid");
    }
    if (mutation.report) {
      if (mutation.report.reviewId !== mutation.review.id
        || mutation.report.studentId !== mutation.review.studentId
        || mutation.report.enrolmentId !== mutation.review.enrolmentId
        || mutation.report.sessionId !== mutation.assessmentSession.id
        || mutation.report.curriculumVersionId !== currentEnrolment.curriculumVersionId
        || mutation.report.type !== (mutation.review.kind === "final_review" ? "curriculum_completion" : "mid_curriculum_progress")
        || mutation.report.status !== "current") {
        throw new InvalidDomainTransitionError("report_ownership");
      }
      const existingReport = before.reportVersions.find((item) => item.id === mutation.report?.id);
      if (existingReport && JSON.stringify(existingReport) !== JSON.stringify(mutation.report)) throw new InvalidDomainTransitionError("report_history_changed");
    }
    if (mutation.supersededReport) {
      const existingReport = before.reportVersions.find((item) => item.id === mutation.supersededReport?.id);
      if (!existingReport || existingReport.reviewId !== mutation.review.id || existingReport.status !== "current") {
        throw new InvalidDomainTransitionError("report_supersession_invalid");
      }
      const allowed = { ...existingReport, status: "superseded" as const };
      if (JSON.stringify(allowed) !== JSON.stringify(mutation.supersededReport)) throw new InvalidDomainTransitionError("report_history_changed");
    }
    if (mutation.review.status === "completed" && (mutation.report === null || mutation.report.status !== "current")) throw new InvalidDomainTransitionError("review_report_missing");
    if (mutation.review.status === "completed" && mutation.report && mutation.review.reportVersionId !== mutation.report.id) {
      throw new InvalidDomainTransitionError("review_report_scope");
    }
    if (mutation.review.status !== "completed" && (mutation.report !== null || mutation.supersededReport !== null || mutation.enrolment !== null)) {
      throw new InvalidDomainTransitionError("review_completion_state_invalid");
    }
    if (mutation.review.status === "completed" && mutation.review.kind === "final_review" && mutation.enrolment === null) {
      throw new InvalidDomainTransitionError("review_enrolment_completion_missing");
    }
    if (mutation.review.kind === "mid_review" && mutation.enrolment !== null) {
      throw new InvalidDomainTransitionError("review_enrolment_completion_invalid");
    }
    if (mutation.enrolment && (mutation.enrolment.id !== currentEnrolment.id || mutation.enrolment.studentId !== currentEnrolment.studentId || mutation.enrolment.curriculumVersionId !== currentEnrolment.curriculumVersionId || mutation.enrolment.status !== "completed" || mutation.enrolment.completedAt === null || !Number.isFinite(Date.parse(mutation.enrolment.completedAt)))) {
      throw new InvalidDomainTransitionError("review_enrolment_completion_invalid");
    }
    const activityIds = [...new Set(mutation.activityRecords.map((record) => record.id))];
    const existingActivityRows = activityIds.length === 0
      ? { results: [] as StoredRow[] }
      : await this.database.prepare(`SELECT id, payload FROM tuition360_activity_records WHERE id IN (${activityIds.map(() => "?").join(", ")})`).bind(...activityIds).all<StoredRow>();
    const existingActivities = new Map(existingActivityRows.results.map((row) => {
      const record = parseActivityRecord(row);
      return [record.id, record] as const;
    }));
    const newActivities = mutation.activityRecords.filter((record) => {
      const existing = existingActivities.get(record.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(record)) throw new InvalidDomainTransitionError("activity_history_changed");
      return !existing;
    });

    const now = new Date().toISOString();
    const statements: D1Statement[] = changedResources.flatMap((resource) => this.revisionStatements(resource, mutation.expectedRevisions.get(resource) ?? 0, (currentRevisions.get(resource) ?? 0) + 1, now));
    statements.push(insertEntityStatement(this.database, "assessmentSessions", mutation.assessmentSession, now, null));
    statements.push(insertReviewStatement(this.database, mutation.review, now));
    if (mutation.supersededReport) statements.push(insertReportVersionStatement(this.database, mutation.supersededReport, now));
    if (mutation.report) statements.push(insertReportVersionStatement(this.database, mutation.report, now));
    if (mutation.enrolment) statements.push(insertEntityStatement(
      this.database,
      "enrolments",
      mutation.enrolment,
      now,
      null,
      null,
      enrolmentColumns.has("previous_enrolment_id"),
      enrolmentColumns.has("relationship_type"),
      enrolmentColumns.has("delivery_started_at"),
    ));
    statements.push(...newActivities.map((record) => insertEntityStatement(this.database, "activityRecords", record, now, null)));
    statements.push(...auditStatements);
    try {
      const results = await this.database.batch(statements);
      if (results.some((result) => !result.success)) throw new Error("Tuition360 review persistence failed");
    } catch (error: unknown) {
      const latestEntries = await Promise.all(changedResources.map(async (resource) => [resource, await this.readRevision(resource)] as const));
      const latest = new Map(latestEntries);
      if (changedResources.some((resource) => latest.get(resource) !== mutation.expectedRevisions.get(resource))) return null;
      throw error;
    }
    return new Map(changedResources.map((resource) => [resource, (currentRevisions.get(resource) ?? 0) + 1] as const));
  }

  async persistNextEnrolment(
    mutation: Tuition360NextEnrolmentMutation,
    auditStatements: readonly Tuition360D1Statement[],
  ): Promise<ReadonlyMap<Tuition360Resource, number> | null> {
    if (auditStatements.length === 0) throw new Error("Next enrolment mutation requires an audit statement");
    const [enrolmentRevision, reviewRevision] = await Promise.all([
      this.readRevision("enrolments"),
      this.readRevision("reviews"),
    ]);
    if (enrolmentRevision !== mutation.expectedRevisions.get("enrolments") || reviewRevision !== mutation.expectedRevisions.get("reviews")) return null;

    const before = await this.load();
    const next = mutation.enrolment;
    const previous = before.enrolments.find((item) => item.id === next.previousEnrolmentId);
    const sourceReview = before.reviews.find((item) => item.id === next.sourceReviewId);
    const existing = before.enrolments.find((item) => item.previousEnrolmentId === next.previousEnrolmentId || item.sourceReviewId === next.sourceReviewId);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(next)) throw new InvalidDomainTransitionError("next_enrolment_duplicate");
      return new Map([["enrolments", enrolmentRevision], ["reviews", reviewRevision]]);
    }
    if (!previous || !sourceReview) throw new InvalidDomainTransitionError("next_enrolment_source_missing");
    for (const review of mutation.reviews) {
      if (review.enrolmentId !== next.id || review.studentId !== next.studentId) {
        throw new InvalidDomainTransitionError("review_reference");
      }
    }
    const nextDatabase: EduTrackDatabase = {
      ...before,
      enrolments: [...before.enrolments, next],
      reviews: [...before.reviews, ...mutation.reviews],
      activityRecords: [...before.activityRecords, ...mutation.activityRecords],
    };
    validateResourceTransition(before, nextDatabase, "enrolments");

    const activityIds = [...new Set(mutation.activityRecords.map((record) => record.id))];
    const existingActivityRows = activityIds.length === 0
      ? { results: [] as StoredRow[] }
      : await this.database.prepare(`SELECT id, payload FROM tuition360_activity_records WHERE id IN (${activityIds.map(() => "?").join(", ")})`).bind(...activityIds).all<StoredRow>();
    const existingActivities = new Map(existingActivityRows.results.map((row) => {
      const record = parseActivityRecord(row);
      return [record.id, record] as const;
    }));
    const newActivities = mutation.activityRecords.filter((record) => {
      const existingRecord = existingActivities.get(record.id);
      if (existingRecord && JSON.stringify(existingRecord) !== JSON.stringify(record)) throw new InvalidDomainTransitionError("activity_history_changed");
      return !existingRecord;
    });
    const now = new Date().toISOString();
    const nextReviewRevision = mutation.reviews.length > 0 ? reviewRevision + 1 : reviewRevision;
    // E1's relationship_type/predecessor_enrolment_id columns are provisional
    // (migrations/0016_e1_relationship_metadata.sql) and not every caller's
    // migrated database has them yet — detect at runtime rather than assume,
    // unlike the always-required previous_enrolment_id/source_review_id pair
    // this method's own migration (0009) predates.
    const enrolmentColumns = await this.tableColumns("tuition360_enrolments");
    const supportsNextProvenance = enrolmentColumns.has("previous_enrolment_id");
    const supportsRelationshipMetadata = enrolmentColumns.has("relationship_type");
    const supportsDeliveryStartedAt = enrolmentColumns.has("delivery_started_at");
    const statements: D1Statement[] = [
      ...this.revisionStatements("enrolments", mutation.expectedRevisions.get("enrolments") ?? 0, enrolmentRevision + 1, now),
      ...(mutation.reviews.length > 0
        ? this.revisionStatements("reviews", mutation.expectedRevisions.get("reviews") ?? 0, nextReviewRevision, now)
        : this.revisionCheckStatements("reviews", mutation.expectedRevisions.get("reviews") ?? 0)),
      insertEntityStatement(this.database, "enrolments", next, now, null, null, supportsNextProvenance, supportsRelationshipMetadata, supportsDeliveryStartedAt),
      ...mutation.reviews.map((review) => insertReviewStatement(this.database, review, now)),
      ...newActivities.map((record) => insertEntityStatement(this.database, "activityRecords", record, now, null)),
      ...auditStatements,
    ];
    try {
      const results = await this.database.batch(statements);
      if (results.some((result) => !result.success)) throw new Error("Tuition360 next enrolment persistence failed");
    } catch (error: unknown) {
      const latestRevisions = await Promise.all([
        this.readRevision("enrolments"),
        this.readRevision("reviews"),
      ]);
      if (latestRevisions[0] !== mutation.expectedRevisions.get("enrolments") || latestRevisions[1] !== mutation.expectedRevisions.get("reviews")) return null;
      throw error;
    }
    return new Map([["enrolments", enrolmentRevision + 1], ["reviews", nextReviewRevision]]);
  }

  /**
   * E1 (next-version-local/provisional) — analogous to persistNextEnrolment
   * for `createProgressionEnrolment`. Unlike the legacy next-curriculum path,
   * the predecessor need not be `completed` at persistence time (E1A §6);
   * idempotency is keyed on `predecessorEnrolmentId`, not a completed
   * source review, since none exists yet for this path (E1A §9).
   */
  async persistProgressionEnrolment(
    mutation: Tuition360ProgressionEnrolmentMutation,
    auditStatements: readonly Tuition360D1Statement[],
  ): Promise<ReadonlyMap<Tuition360Resource, number> | null> {
    if (auditStatements.length === 0) throw new Error("Progression enrolment mutation requires an audit statement");
    const [enrolmentRevision, reviewRevision] = await Promise.all([
      this.readRevision("enrolments"),
      this.readRevision("reviews"),
    ]);
    if (enrolmentRevision !== mutation.expectedRevisions.get("enrolments") || reviewRevision !== mutation.expectedRevisions.get("reviews")) return null;

    const before = await this.load();
    const next = mutation.enrolment;
    const predecessor = before.enrolments.find((item) => item.id === next.predecessorEnrolmentId);
    const existing = before.enrolments.find((item) => item.predecessorEnrolmentId === next.predecessorEnrolmentId && item.relationshipType === "progression");
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(next)) throw new InvalidDomainTransitionError("progression_enrolment_duplicate");
      return new Map([["enrolments", enrolmentRevision], ["reviews", reviewRevision]]);
    }
    if (!predecessor) throw new InvalidDomainTransitionError("progression_enrolment_predecessor_missing");
    if (predecessor.studentId !== next.studentId) throw new InvalidDomainTransitionError("progression_enrolment_cross_student");
    for (const review of mutation.reviews) {
      if (review.enrolmentId !== next.id || review.studentId !== next.studentId) {
        throw new InvalidDomainTransitionError("review_reference");
      }
    }
    const nextDatabase: EduTrackDatabase = {
      ...before,
      enrolments: [...before.enrolments, next],
      reviews: [...before.reviews, ...mutation.reviews],
      activityRecords: [...before.activityRecords, ...mutation.activityRecords],
    };
    validateResourceTransition(before, nextDatabase, "enrolments");

    const activityIds = [...new Set(mutation.activityRecords.map((record) => record.id))];
    const existingActivityRows = activityIds.length === 0
      ? { results: [] as StoredRow[] }
      : await this.database.prepare(`SELECT id, payload FROM tuition360_activity_records WHERE id IN (${activityIds.map(() => "?").join(", ")})`).bind(...activityIds).all<StoredRow>();
    const existingActivities = new Map(existingActivityRows.results.map((row) => {
      const record = parseActivityRecord(row);
      return [record.id, record] as const;
    }));
    const newActivities = mutation.activityRecords.filter((record) => {
      const existingRecord = existingActivities.get(record.id);
      if (existingRecord && JSON.stringify(existingRecord) !== JSON.stringify(record)) throw new InvalidDomainTransitionError("activity_history_changed");
      return !existingRecord;
    });
    const now = new Date().toISOString();
    const nextReviewRevision = mutation.reviews.length > 0 ? reviewRevision + 1 : reviewRevision;
    const enrolmentColumns = await this.tableColumns("tuition360_enrolments");
    const statements: D1Statement[] = [
      ...this.revisionStatements("enrolments", mutation.expectedRevisions.get("enrolments") ?? 0, enrolmentRevision + 1, now),
      ...(mutation.reviews.length > 0
        ? this.revisionStatements("reviews", mutation.expectedRevisions.get("reviews") ?? 0, nextReviewRevision, now)
        : this.revisionCheckStatements("reviews", mutation.expectedRevisions.get("reviews") ?? 0)),
      insertEntityStatement(
        this.database,
        "enrolments",
        next,
        now,
        null,
        null,
        enrolmentColumns.has("previous_enrolment_id"),
        enrolmentColumns.has("relationship_type"),
        enrolmentColumns.has("delivery_started_at"),
      ),
      ...mutation.reviews.map((review) => insertReviewStatement(this.database, review, now)),
      ...newActivities.map((record) => insertEntityStatement(this.database, "activityRecords", record, now, null)),
      ...auditStatements,
    ];
    try {
      const results = await this.database.batch(statements);
      if (results.some((result) => !result.success)) throw new Error("Tuition360 progression enrolment persistence failed");
    } catch (error: unknown) {
      const latestRevisions = await Promise.all([
        this.readRevision("enrolments"),
        this.readRevision("reviews"),
      ]);
      if (latestRevisions[0] !== mutation.expectedRevisions.get("enrolments") || latestRevisions[1] !== mutation.expectedRevisions.get("reviews")) return null;
      throw error;
    }
    return new Map([["enrolments", enrolmentRevision + 1], ["reviews", nextReviewRevision]]);
  }

  async persistLessonMutation(
    mutation: Tuition360LessonMutation,
    auditStatements: readonly Tuition360D1Statement[],
  ): Promise<ReadonlyMap<Tuition360Resource, number> | null> {
    if (auditStatements.length === 0) throw new Error("Lesson mutation requires an audit statement");
    const [lessonRevision, enrolmentRevision] = await Promise.all([
      this.readRevision("lessons"),
      this.readRevision("enrolments"),
    ]);
    if (lessonRevision !== mutation.expectedLessonRevision || enrolmentRevision !== mutation.expectedEnrolmentRevision) return null;
    if (mutation.enrolment === null && mutation.lessonSessions.length === 0 && mutation.activityRecords.length === 0 && mutation.reviews.length === 0) {
      return new Map([["lessons", lessonRevision], ["enrolments", enrolmentRevision]]);
    }

    const enrolmentId = mutation.enrolment?.id ?? mutation.lessonSessions[0]?.enrolmentId ?? null;
    if (!enrolmentId) throw new InvalidDomainTransitionError("lesson_enrolment_missing");
    const currentEnrolmentScope = scopeCondition("enrolments", this.scope);
    const currentEnrolmentRow = await this.database
      .prepare(`SELECT id, payload FROM tuition360_enrolments WHERE id = ? AND (${currentEnrolmentScope.sql}) LIMIT 1`)
      .bind(enrolmentId, ...currentEnrolmentScope.params)
      .first<StoredRow>();
    if (!currentEnrolmentRow) throw new InvalidDomainTransitionError("lesson_enrolment_missing");
    const currentEnrolment = parseEnrolment(currentEnrolmentRow);
    if (mutation.enrolment) {
      if (currentEnrolment.studentId !== mutation.enrolment.studentId
        || currentEnrolment.curriculumVersionId !== mutation.enrolment.curriculumVersionId
        || currentEnrolment.teacherId !== mutation.enrolment.teacherId
        || currentEnrolment.sourceScreeningId !== mutation.enrolment.sourceScreeningId) {
        throw new InvalidDomainTransitionError("enrolment_identity_changed");
      }
      if (currentEnrolment.status === "completed" && JSON.stringify(currentEnrolment) !== JSON.stringify(mutation.enrolment)) {
        throw new InvalidDomainTransitionError("enrolment_final_state_invalid");
      }
    }

    const currentLessonRows = await this.database
      .prepare("SELECT id, payload FROM tuition360_lesson_sessions WHERE enrolment_id = ?")
      .bind(enrolmentId)
      .all<StoredRow>();
    const currentLessons = new Map(currentLessonRows.results.map((row) => {
      const lesson = parseLessonSession(row);
      return [lesson.id, lesson] as const;
    }));
    const mutationLessonIds = [...new Set(mutation.lessonSessions.map((lesson) => lesson.id))];
    const storedLessonRows = mutationLessonIds.length === 0
      ? { results: [] as StoredRow[] }
      : await this.database
        .prepare(`SELECT id, payload FROM tuition360_lesson_sessions WHERE id IN (${mutationLessonIds.map(() => "?").join(", ")})`)
        .bind(...mutationLessonIds)
        .all<StoredRow>();
    const storedLessons = new Map(storedLessonRows.results.map((row) => {
      const lesson = parseLessonSession(row);
      return [lesson.id, lesson] as const;
    }));
    const templateIds = [...new Set(mutation.lessonSessions.map((lesson) => lesson.lessonTemplateId))];
    const templateRows = templateIds.length === 0
      ? { results: [] as StoredRow[] }
      : await this.database
        .prepare(`SELECT id, payload FROM tuition360_lesson_templates WHERE id IN (${templateIds.map(() => "?").join(", ")})`)
        .bind(...templateIds)
        .all<StoredRow>();
    const templates = new Map(templateRows.results.map((row) => {
      const template = parseLessonTemplate(row);
      return [template.id, template] as const;
    }));
    const changedLessons = new Map<string, LessonSession>();
    for (const lesson of mutation.lessonSessions) {
      if (lesson.enrolmentId !== enrolmentId || lesson.studentId !== currentEnrolment.studentId) {
        throw new InvalidDomainTransitionError("lesson_reference");
      }
      const template = templates.get(lesson.lessonTemplateId);
      if (!template || template.curriculumVersionId !== currentEnrolment.curriculumVersionId || template.order !== lesson.lessonOrder) {
        throw new InvalidDomainTransitionError("lesson_template_reference");
      }
      const current = currentLessons.get(lesson.id);
      if (!current && storedLessons.has(lesson.id)) {
        throw new InvalidDomainTransitionError("lesson_reference");
      }
      if (lessonSessionTransitionError(current ?? null, lesson)) {
        throw new InvalidDomainTransitionError("lesson_transition_invalid");
      }
      if (!current || JSON.stringify(current) !== JSON.stringify(lesson)) changedLessons.set(lesson.id, lesson);
    }
    for (const review of mutation.reviews) {
      if (review.enrolmentId !== enrolmentId || review.studentId !== currentEnrolment.studentId) {
        throw new InvalidDomainTransitionError("review_reference");
      }
    }

    const activityIds = [...new Set(mutation.activityRecords.map((record) => record.id))];
    const currentActivityRows = activityIds.length === 0
      ? { results: [] as StoredRow[] }
      : await this.database
        .prepare(`SELECT id, payload FROM tuition360_activity_records WHERE id IN (${activityIds.map(() => "?").join(", ")})`)
        .bind(...activityIds)
        .all<StoredRow>();
    const currentActivities = new Map(currentActivityRows.results.map((row) => {
      const activity = parseActivityRecord(row);
      return [activity.id, activity] as const;
    }));
    const newActivities = mutation.activityRecords.filter((activity) => {
      const current = currentActivities.get(activity.id);
      if (current && JSON.stringify(current) !== JSON.stringify(activity)) {
        throw new InvalidDomainTransitionError("activity_history_changed");
      }
      return !current;
    });
    if (mutation.enrolment === null && changedLessons.size === 0 && newActivities.length === 0 && mutation.reviews.length === 0) {
      return new Map([["lessons", lessonRevision], ["enrolments", enrolmentRevision]]);
    }

    const now = new Date().toISOString();
    // Brand-new review rows tied to an enrolment only just reaching delivery
    // for the first time — nothing else can be racing to write them, so this
    // reads its own fresh revision rather than requiring the caller to track
    // and supply a "reviews" expected revision for what is almost always a
    // pure lesson-start operation.
    const reviewRevisionBefore = mutation.reviews.length > 0 ? await this.readRevision("reviews") : 0;
    const enrolmentColumns = mutation.enrolment
      ? await this.tableColumns("tuition360_enrolments")
      : new Set<string>();
    const supportsRelationshipMetadata = enrolmentColumns.has("relationship_type");
    const supportsDeliveryStartedAt = enrolmentColumns.has("delivery_started_at");
    const hasLegacyNextProvenance = mutation.enrolment !== null
      && (mutation.enrolment.previousEnrolmentId !== null || mutation.enrolment.sourceReviewId !== null);
    const enrolmentStatement = mutation.enrolment === null
      ? null
      : supportsRelationshipMetadata && hasLegacyNextProvenance
        ? updateLegacyEnrolmentStatement(this.database, mutation.enrolment, now)
        : insertEntityStatement(
          this.database,
          "enrolments",
          mutation.enrolment,
          now,
          null,
          null,
          false,
          supportsRelationshipMetadata,
          supportsDeliveryStartedAt,
        );
    const statements: D1Statement[] = [
      ...this.revisionStatements("lessons", mutation.expectedLessonRevision, lessonRevision + 1, now),
      ...(enrolmentStatement ? [enrolmentStatement] : []),
      ...[...changedLessons.values()].map((lesson) => insertEntityStatement(this.database, "lessonSessions", lesson, now, null)),
      ...mutation.reviews.map((review) => insertReviewStatement(this.database, review, now)),
      ...newActivities.map((activity) => insertEntityStatement(this.database, "activityRecords", activity, now, null)),
      ...auditStatements,
    ];
    if (mutation.reviews.length > 0) statements.push(...this.revisionStatements("reviews", reviewRevisionBefore, reviewRevisionBefore + 1, now));
    if (mutation.enrolment) statements.unshift(...this.revisionStatements("enrolments", mutation.expectedEnrolmentRevision, enrolmentRevision + 1, now));
    const results = await this.database.batch(statements);
    if (results.some((result) => !result.success)) throw new Error("Tuition360 Lesson persistence failed");
    return new Map([
      ["lessons", lessonRevision + 1],
      ["enrolments", mutation.enrolment ? enrolmentRevision + 1 : enrolmentRevision],
      ...(mutation.reviews.length > 0 ? [["reviews", reviewRevisionBefore + 1] as const] : []),
    ]);
  }

  async getLessonSession(id: string): Promise<LessonSession | null> {
    const { sql, params } = scopeCondition("lessonSessions", this.scope);
    const row = await this.database
      .prepare(`SELECT id, payload FROM tuition360_lesson_sessions WHERE id = ? AND (${sql}) LIMIT 1`)
      .bind(id, ...params)
      .first<StoredRow>();
    return row ? parseLessonSession(row) : null;
  }

  async listLessonSessionsForEnrolment(enrolmentId: string): Promise<readonly LessonSession[]> {
    const { sql, params } = scopeCondition("lessonSessions", this.scope);
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_lesson_sessions WHERE enrolment_id = ? AND (${sql}) ORDER BY json_extract(payload, '$.lessonOrder'), id`)
      .bind(enrolmentId, ...params)
      .all<StoredRow>();
    return rows.results.map(parseLessonSession);
  }

  private async loadCollections(collections: readonly CollectionKey[]): Promise<EduTrackDatabase> {
    const values = await Promise.all(collections.filter((collection) => collection !== "studentGuardians").map(async (collection) => {
      const table = COLLECTION_TABLES[collection];
      const { sql, params } = scopeCondition(collection, this.scope);
      let rows: { readonly results: StoredRow[] };
      try {
        rows = await this.database.prepare(`SELECT id, payload FROM ${table} WHERE ${sql}`).bind(...params).all<StoredRow>();
      } catch (error: unknown) {
        if (isMissingTableError(error)) return [collection, []] as const;
        throw error;
      }
      const parsed = collection === "takeHomeNotes"
        ? rows.results.map(parseTakeHomeNote)
        : parseRows(rows.results, collection);
      return [collection, parsed] as const;
    }));
    let links: { readonly results: StudentGuardianRow[] } = { results: [] };
    if (collections.includes("studentGuardians")) {
      const { sql, params } = scopeCondition("studentGuardians", this.scope);
      try {
        links = await this.database.prepare(`SELECT student_id, guardian_id, is_primary, created_at FROM tuition360_student_guardians WHERE ${sql}`).bind(...params).all<StudentGuardianRow>();
      } catch (error: unknown) {
        if (!isMissingTableError(error)) throw error;
      }
    }
    const candidate = {
      ...emptyDatabase(),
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
      "SELECT id, payload FROM tuition360_report_versions WHERE id = ? AND student_id = ? LIMIT 1",
    ).bind(share.report_version_id, share.student_id).first<StoredRow>();
    const student = await this.database.prepare(
      "SELECT id, payload FROM tuition360_students WHERE id = ? LIMIT 1",
    ).bind(share.student_id).first<StoredRow>();
    const guardian = await this.database.prepare(
      `SELECT id, payload FROM tuition360_guardians
       WHERE id = ? AND EXISTS (
         SELECT 1 FROM tuition360_student_guardians
         WHERE guardian_id = tuition360_guardians.id AND student_id = ?
       ) LIMIT 1`,
    ).bind(share.guardian_id, share.student_id).first<StoredRow>();
    if (!report || !student || !guardian) return null;
    const reportEntity = parseRows([report], "reportVersions")[0] ?? null;
    if (!reportEntity || stringField(reportEntity, "status") !== "current") return null;
    const recommendationId = reportEntity ? stringField(reportEntity, "recommendationCurriculumDefinitionId") : null;
    const recommendation = recommendationId
      ? await this.database.prepare(
        "SELECT id, payload FROM tuition360_curriculum_definitions WHERE id = ? LIMIT 1",
      ).bind(recommendationId).first<StoredRow>()
      : null;
    const recommendationVersionId = stringField(reportEntity, "recommendationCurriculumVersionId");
    const sourceScreeningId = stringField(reportEntity, "sessionId");
    const actionableRecommendation = reportEntity?.type === "screening_evaluation"
      && recommendation !== null
      && recommendationId !== null
      && recommendationVersionId !== null
      && sourceScreeningId !== null
      && await this.database.prepare(
        `SELECT id FROM tuition360_enrolments
         WHERE source_screening_id = ? AND student_id = ? AND curriculum_version_id = ? AND status = 'recommended'
         LIMIT 1`,
      ).bind(sourceScreeningId, share.student_id, recommendationVersionId).first<{ readonly id: string }>() !== null;
    const decision = await this.database.prepare(
      "SELECT id, payload FROM tuition360_parent_decisions WHERE report_version_id = ? AND student_id = ? AND guardian_id = ? LIMIT 1",
    ).bind(share.report_version_id, share.student_id, share.guardian_id).first<StoredRow>();
    return {
      report: reportEntity,
      student: parseRows([student], "students")[0] ?? null,
      guardian: parseRows([guardian], "guardians")[0] ?? null,
      recommendation: recommendation ? parseRows([recommendation], "curriculumDefinitions")[0] ?? null : null,
      decision: decision ? parseRows([decision], "parentDecisions")[0] ?? null : null,
      actionableRecommendation,
    };
  }

  async recordParentDecision(
    token: string,
    decision: "accepted" | "discussion_requested",
    auditStatement: Tuition360D1Statement | null = null,
  ): Promise<Readonly<Record<string, unknown>> | null> {
    const tokenHash = await hashToken(token);
    const share = await this.findActiveParentShare(tokenHash);
    if (!share) return null;
    const current = await this.findParentReport(token);
    if (!current || !isRecord(current.report) || !isRecord(current.guardian)) return null;
    const report = current.report;
    const guardian = current.guardian;
    if (isRecord(current.decision)) return current;
    if (stringField(report, "status") !== "current") return null;
    const now = new Date().toISOString();
    const reportVersionId = stringField(report, "id");
    const studentId = stringField(report, "studentId");
    const guardianId = stringField(guardian, "id");
    if (!reportVersionId || !studentId || guardianId !== share.guardian_id || studentId !== share.student_id) return null;
    const recommendationId = stringField(report, "recommendationCurriculumDefinitionId");
    const sourceScreeningId = stringField(report, "sessionId");
    const recommendationVersionId = stringField(report, "recommendationCurriculumVersionId");
    if (decision === "accepted" && (!recommendationId || !sourceScreeningId || !recommendationVersionId)) return null;
    if (decision === "accepted") {
      const recommendation = await this.database.prepare(
        `SELECT id FROM tuition360_enrolments
         WHERE source_screening_id = ? AND student_id = ? AND curriculum_version_id = ? AND status = 'recommended'
         LIMIT 1`,
      ).bind(sourceScreeningId, studentId, recommendationVersionId).first<{ readonly id: string }>();
      if (!recommendation) return null;
    }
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
      ...(auditStatement === null ? [] : [auditStatement]),
      this.database.prepare(
        `UPDATE tuition360_parent_report_access
         SET status = 'viewed', payload = json_set(payload, '$.status', 'viewed'), updated_at = ?
         WHERE token_hash = ? AND status IN ('sent', 'viewed')`,
      ).bind(now, tokenHash),
    ];
    if (decision === "accepted" && recommendationId && sourceScreeningId && recommendationVersionId) {
      if (enrolmentRevision === null) throw new Error("Missing enrolment revision");
      statements.unshift(...this.revisionStatements("enrolments", enrolmentRevision, enrolmentRevision + 1, now));
      statements.push(this.database.prepare(
        `UPDATE tuition360_enrolments
         SET status = 'parent_accepted', payload = json_set(payload, '$.status', 'parent_accepted'), updated_at = ?
         WHERE source_screening_id = ? AND student_id = ? AND curriculum_version_id = ? AND status = 'recommended'`,
      ).bind(now, sourceScreeningId, studentId, recommendationVersionId));
      statements.push(this.database.prepare(
        "INSERT INTO tuition360_resource_revisions (resource_key, revision, updated_at) SELECT NULL, NULL, NULL WHERE changes() = 0",
      ));
    }
    let results: readonly D1Result[];
    try {
      results = await this.database.batch(statements);
    } catch (error: unknown) {
      if (error instanceof Error && error.message.toLowerCase().includes("unique")) {
        const existing = await this.findParentReport(token);
        if (existing) return existing;
      }
      throw error;
    }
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

  private async tableColumns(table: string): Promise<ReadonlySet<string>> {
    const rows = await this.database.prepare(`PRAGMA table_info(${table})`).all<ColumnRow>();
    return new Set(rows.results.map((row) => row.name));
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

  private revisionCheckStatements(
    resource: Tuition360Resource,
    expectedRevision: number,
  ): readonly D1Statement[] {
    return [
      this.database.prepare(
        `INSERT INTO ${RESOURCE_REVISION_TABLE} (resource_key, revision, updated_at)
         VALUES (?, 0, ?)
         ON CONFLICT(resource_key) DO NOTHING`,
      ).bind(revisionKey(resource), new Date().toISOString()),
      this.database.prepare(
        `UPDATE ${RESOURCE_REVISION_TABLE}
         SET revision = revision
         WHERE resource_key = ? AND revision = ?`,
      ).bind(revisionKey(resource), expectedRevision),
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

  private screeningResultStatements(database: EduTrackDatabase, now: string, sessionIds?: ReadonlySet<string>): readonly D1Statement[] {
    const statements: D1Statement[] = [];
    for (const session of database.assessmentSessions) {
      if (session.kind !== "screening") continue;
      if (sessionIds && !sessionIds.has(session.id)) continue;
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

  // --- N5 global search --------------------------------------------------
  // Every method here is a single, independently-scoped, parameterized SQL
  // query per entity type (never a cross-table UNION, never a string-built
  // WHERE value) — see likePattern() above for wildcard escaping. Each is
  // capped by its own `limit` argument; the caller (worker/search-api.ts)
  // is what enforces the overall per-group result cap from the search
  // contract, this layer just never over-fetches past what it's asked for.

  /** Students matching by name or id — used by GET /api/search's "students" group. */
  async searchStudents(q: string, limit: number): Promise<readonly Student[]> {
    const scope = scopeCondition("students", this.scope);
    const pattern = likePattern(q);
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_students WHERE (${scope.sql}) AND (json_extract(payload, '$.name') LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\') ORDER BY json_extract(payload, '$.name') ASC, id ASC LIMIT ?`)
      .bind(...scope.params, pattern, pattern, limit)
      .all<StoredRow>();
    return parseRows(rows.results, "students") as unknown as readonly Student[];
  }

  /**
   * Guardians matching by name, with each match's linked student(s) resolved
   * for display/drill-down context. Never returns `email`/`phone` at this
   * layer either (they're not selected), but worker/search-api.ts is still
   * responsible for shaping the final response — this only supplies rows.
   */
  async searchGuardians(q: string, limit: number): Promise<Readonly<{ readonly guardians: readonly Guardian[]; readonly studentsByGuardianId: ReadonlyMap<string, Student> }>> {
    const scope = scopeCondition("guardians", this.scope);
    const pattern = likePattern(q);
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_guardians WHERE (${scope.sql}) AND json_extract(payload, '$.name') LIKE ? ESCAPE '\\' ORDER BY json_extract(payload, '$.name') ASC, id ASC LIMIT ?`)
      .bind(...scope.params, pattern, limit)
      .all<StoredRow>();
    const guardians = parseRows(rows.results, "guardians") as unknown as readonly Guardian[];
    const guardianIds = guardians.map((guardian) => guardian.id);
    const linkRows = guardianIds.length === 0
      ? []
      : (await this.database
        .prepare(`SELECT student_id, guardian_id FROM tuition360_student_guardians WHERE guardian_id IN (${guardianIds.map(() => "?").join(", ")}) AND is_primary = 1`)
        .bind(...guardianIds)
        .all<{ student_id: string; guardian_id: string }>()).results;
    const studentIds = [...new Set(linkRows.map((link) => link.student_id))];
    const studentRows = studentIds.length === 0 ? [] : await this.rowsForValues("tuition360_students", "id", studentIds);
    const studentsById = new Map((parseRows(studentRows, "students") as unknown as readonly Student[]).map((student) => [student.id, student]));
    const studentsByGuardianId = new Map<string, Student>();
    for (const link of linkRows) {
      const student = studentsById.get(link.student_id);
      if (student) studentsByGuardianId.set(link.guardian_id, student);
    }
    return { guardians, studentsByGuardianId };
  }

  /** Curriculum definitions matching by name or code — institution-wide content, not personal data, so unscoped (see scopeCondition's own comment). */
  async searchCurricula(q: string, limit: number): Promise<readonly CurriculumDefinition[]> {
    const pattern = likePattern(q);
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_curriculum_definitions WHERE json_extract(payload, '$.name') LIKE ? ESCAPE '\\' OR json_extract(payload, '$.code') LIKE ? ESCAPE '\\' ORDER BY json_extract(payload, '$.name') ASC, id ASC LIMIT ?`)
      .bind(pattern, pattern, limit)
      .all<StoredRow>();
    return parseRows(rows.results, "curriculumDefinitions") as unknown as readonly CurriculumDefinition[];
  }

  /**
   * Reports "by student/context": matches students by name, then returns
   * each matching student's current report version(s) — reports have no
   * free-text of their own worth indexing (see N5 2.2's explicit exclusion
   * of raw narrative content), so this is the search entity's real shape:
   * "find the report for this student", not "grep report bodies."
   */
  async searchReports(q: string, limit: number): Promise<Readonly<{ readonly reports: readonly ReportVersion[]; readonly studentsById: ReadonlyMap<string, Student> }>> {
    const studentScope = scopeCondition("students", this.scope);
    const pattern = likePattern(q);
    const studentRows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_students WHERE (${studentScope.sql}) AND json_extract(payload, '$.name') LIKE ? ESCAPE '\\' ORDER BY json_extract(payload, '$.name') ASC, id ASC LIMIT ?`)
      .bind(...studentScope.params, pattern, limit)
      .all<StoredRow>();
    const students = parseRows(studentRows.results, "students") as unknown as readonly Student[];
    const studentIds = students.map((student) => student.id);
    if (studentIds.length === 0) return { reports: [], studentsById: new Map() };
    const reportScope = scopeCondition("reportVersions", this.scope);
    const rows = await this.database
      .prepare(`SELECT id, payload FROM tuition360_report_versions WHERE (${reportScope.sql}) AND status = 'current' AND student_id IN (${studentIds.map(() => "?").join(", ")}) ORDER BY json_extract(payload, '$.publishedAt') DESC, id ASC LIMIT ?`)
      .bind(...reportScope.params, ...studentIds, limit)
      .all<StoredRow>();
    const reports = parseRows(rows.results, "reportVersions") as unknown as readonly ReportVersion[];
    return { reports, studentsById: new Map(students.map((student) => [student.id, student])) };
  }
}
