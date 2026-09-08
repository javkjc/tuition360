import { isActivityType } from "../lib/domain/types";
import type {
  AssessmentDefinition,
  AssessmentSession,
  AssessmentVersion,
  ActivityRecord,
  CurriculumDefinition,
  CurriculumVersion,
  Enrolment,
  Guardian,
  LessonSession,
  LessonTemplate,
  ParentDecision,
  ReportShare,
  ReportVersion,
  Review,
  RubricDefinition,
  RubricVersion,
  School,
  StaffUser,
  Student,
  StudentGuardian,
  TakeHomeNote,
} from "../lib/domain/types";
import { emptyDatabase, isEduTrackDatabase, type EduTrackDatabase } from "./storage";

export const TUITION360_RESOURCES = [
  "dashboard",
  "students",
  "curricula",
  "enrolments",
  "screenings",
  "lessons",
  "assignments",
  "reviews",
  "reports",
] as const;

export type Tuition360Resource = (typeof TUITION360_RESOURCES)[number];
export type DatabaseCollection = keyof EduTrackDatabase;

export type StudentsResource = Readonly<{
  readonly schools: School[];
  readonly staffUsers: StaffUser[];
  readonly students: Student[];
  readonly guardians: Guardian[];
  readonly studentGuardians: StudentGuardian[];
  readonly activityRecords: ActivityRecord[];
}>;

export type CurriculaResource = Readonly<{
  readonly assessmentDefinitions: AssessmentDefinition[];
  readonly assessmentVersions: AssessmentVersion[];
  readonly rubricDefinitions: RubricDefinition[];
  readonly rubricVersions: RubricVersion[];
  readonly curriculumDefinitions: CurriculumDefinition[];
  readonly curriculumVersions: CurriculumVersion[];
  readonly lessonTemplates: LessonTemplate[];
  readonly activityRecords: ActivityRecord[];
}>;

export type EnrolmentsResource = Readonly<{ readonly enrolments: Enrolment[]; readonly activityRecords: ActivityRecord[] }>;
export type ScreeningsResource = Readonly<{ readonly assessmentSessions: AssessmentSession[]; readonly activityRecords: ActivityRecord[] }>;
export type LessonsResource = Readonly<{ readonly lessonSessions: LessonSession[]; readonly activityRecords: ActivityRecord[] }>;
export type AssignmentsResource = Readonly<{ readonly takeHomeNotes: TakeHomeNote[]; readonly activityRecords: ActivityRecord[] }>;
export type ReviewsResource = Readonly<{
  readonly reviews: Review[];
  readonly assessmentSessions: AssessmentSession[];
  readonly activityRecords: ActivityRecord[];
}>;
export type ReportsResource = Readonly<{
  readonly reportVersions: ReportVersion[];
  readonly reportShares: ReportShare[];
  readonly parentDecisions: ParentDecision[];
  readonly activityRecords: ActivityRecord[];
}>;
export type DashboardResource = Readonly<{ readonly activityRecords: ActivityRecord[] }>;

export type Tuition360ResourcePayload =
  | DashboardResource
  | StudentsResource
  | CurriculaResource
  | EnrolmentsResource
  | ScreeningsResource
  | LessonsResource
  | AssignmentsResource
  | ReviewsResource
  | ReportsResource;

export type Tuition360ResourceEnvelope = {
  readonly [Resource in Tuition360Resource]: {
    readonly resource: Resource;
    readonly payload: ExtractResourcePayload<Resource>;
  }
}[Tuition360Resource];

type ExtractResourcePayload<Resource extends Tuition360Resource> =
  Resource extends "dashboard" ? DashboardResource :
    Resource extends "students" ? StudentsResource :
      Resource extends "curricula" ? CurriculaResource :
        Resource extends "enrolments" ? EnrolmentsResource :
          Resource extends "screenings" ? ScreeningsResource :
              Resource extends "lessons" ? LessonsResource :
                Resource extends "assignments" ? AssignmentsResource :
              Resource extends "reviews" ? ReviewsResource : ReportsResource;

export type Tuition360ResourceResponse = Readonly<{
  readonly resource: Tuition360Resource;
  readonly revision: number;
  readonly payload: Tuition360ResourcePayload;
}>;

export type Tuition360ResourcePatchResponse = Readonly<{
  readonly resource: "lessons" | "enrolments" | "assignments" | "reviews" | "reports";
  readonly revision: number;
  readonly patch: Readonly<{
    readonly lessonSessions?: LessonSession[];
    readonly enrolments?: Enrolment[];
    readonly takeHomeNotes?: TakeHomeNote[];
    readonly reviews?: Review[];
    readonly assessmentSessions?: AssessmentSession[];
    readonly reportVersions?: ReportVersion[];
    readonly reportShares?: ReportShare[];
    readonly parentDecisions?: ParentDecision[];
    readonly activityRecords: ActivityRecord[];
  }>;
}>;

export type Tuition360ResourceWrite = Readonly<{
  readonly expectedRevision: number;
  readonly payload: unknown;
}>;

export const TUITION360_RESOURCE_CONFIG = {
  dashboard: { readPermission: "dashboard.read", managePermission: null },
  students: { readPermission: "students.read", managePermission: "students.manage" },
  curricula: { readPermission: "curricula.read", managePermission: "curricula.manage" },
  enrolments: { readPermission: "enrolments.read", managePermission: "enrolments.manage" },
  screenings: { readPermission: "screenings.read", managePermission: "screenings.manage" },
  lessons: { readPermission: "lessons.read", managePermission: "lessons.manage" },
  assignments: { readPermission: "take_home_notes.read", managePermission: "take_home_notes.manage" },
  reviews: { readPermission: "reviews.read", managePermission: "reviews.manage" },
  reports: { readPermission: "reports.read", managePermission: "reports.manage" },
} as const satisfies Readonly<Record<Tuition360Resource, Readonly<{
  readonly readPermission: string;
  readonly managePermission: string | null;
}>>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asDatabaseCandidate(value: unknown): EduTrackDatabase | null {
  if (!isRecord(value)) return null;
  const candidate = { ...emptyDatabase(), ...value };
  return isEduTrackDatabase(candidate) ? candidate : null;
}

export function isActivityRecord(value: unknown): value is ActivityRecord {
  if (!isRecord(value)) return false;
  return typeof value.id === "string"
    && isActivityType(value.type)
    && (value.studentId === null || typeof value.studentId === "string")
    && (value.entityType === null || typeof value.entityType === "string")
    && (value.entityId === null || typeof value.entityId === "string")
    && (value.actorStaffId === null || typeof value.actorStaffId === "string")
    && typeof value.occurredAt === "string"
    && typeof value.summary === "string"
    && (value.tone === "teal" || value.tone === "blue" || value.tone === "amber");
}

function requiredCollections(resource: Tuition360Resource): readonly DatabaseCollection[] {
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

export function extractTuition360Resource(
  database: EduTrackDatabase,
  resource: Tuition360Resource,
): Tuition360ResourceEnvelope {
  switch (resource) {
    case "dashboard":
      return { resource, payload: { activityRecords: database.activityRecords } };
    case "students":
      return { resource, payload: { schools: database.schools, staffUsers: database.staffUsers, students: database.students, guardians: database.guardians, studentGuardians: database.studentGuardians, activityRecords: [] } };
    case "curricula":
      return { resource, payload: {
        assessmentDefinitions: database.assessmentDefinitions,
        assessmentVersions: database.assessmentVersions,
        rubricDefinitions: database.rubricDefinitions,
        rubricVersions: database.rubricVersions,
        curriculumDefinitions: database.curriculumDefinitions,
        curriculumVersions: database.curriculumVersions,
        lessonTemplates: database.lessonTemplates,
        activityRecords: [],
      } };
    case "enrolments":
      return { resource, payload: { enrolments: database.enrolments, activityRecords: [] } };
    case "screenings":
      return { resource, payload: { assessmentSessions: database.assessmentSessions.filter((session) => session.kind === "screening"), activityRecords: [] } };
    case "lessons":
      return { resource, payload: { lessonSessions: database.lessonSessions, activityRecords: [] } };
    case "assignments":
      return { resource, payload: { takeHomeNotes: database.takeHomeNotes, activityRecords: [] } };
    case "reviews":
      return { resource, payload: {
        reviews: database.reviews,
        assessmentSessions: database.assessmentSessions.filter((session) => session.kind !== "screening"),
        activityRecords: [],
      } };
    case "reports":
      return { resource, payload: {
        reportVersions: database.reportVersions,
        reportShares: database.reportShares.map((share) => ({ ...share, token: "" })),
        parentDecisions: database.parentDecisions,
        activityRecords: [],
      } };
  }
}

function mergeActivityRecords(
  current: EduTrackDatabase["activityRecords"],
  incoming: EduTrackDatabase["activityRecords"],
): EduTrackDatabase["activityRecords"] {
  return incoming.length > 0 ? incoming : current;
}

export function mergeTuition360Resource(
  database: EduTrackDatabase,
  envelope: Tuition360ResourceEnvelope,
): EduTrackDatabase {
  switch (envelope.resource) {
    case "dashboard":
      return { ...database, activityRecords: envelope.payload.activityRecords };
    case "students":
      return { ...database, ...envelope.payload, activityRecords: mergeActivityRecords(database.activityRecords, envelope.payload.activityRecords) };
    case "curricula":
      return { ...database, ...envelope.payload, activityRecords: mergeActivityRecords(database.activityRecords, envelope.payload.activityRecords) };
    case "enrolments":
      return { ...database, enrolments: envelope.payload.enrolments, activityRecords: mergeActivityRecords(database.activityRecords, envelope.payload.activityRecords) };
    case "screenings":
      return {
        ...database,
        assessmentSessions: [
          ...database.assessmentSessions.filter((session) => session.kind !== "screening"),
          ...envelope.payload.assessmentSessions,
        ],
        activityRecords: mergeActivityRecords(database.activityRecords, envelope.payload.activityRecords),
      };
    case "lessons":
      return { ...database, lessonSessions: envelope.payload.lessonSessions, activityRecords: mergeActivityRecords(database.activityRecords, envelope.payload.activityRecords) };
    case "assignments":
      return { ...database, takeHomeNotes: envelope.payload.takeHomeNotes, activityRecords: mergeActivityRecords(database.activityRecords, envelope.payload.activityRecords) };
    case "reviews":
      return {
        ...database,
        reviews: envelope.payload.reviews,
        assessmentSessions: [
          ...database.assessmentSessions.filter((session) => session.kind === "screening"),
          ...envelope.payload.assessmentSessions,
        ],
        activityRecords: mergeActivityRecords(database.activityRecords, envelope.payload.activityRecords),
      };
    case "reports":
      return { ...database, ...envelope.payload, activityRecords: mergeActivityRecords(database.activityRecords, envelope.payload.activityRecords) };
  }
}

export function parseTuition360ResourcePayload(
  resource: Tuition360Resource,
  value: unknown,
): Tuition360ResourceEnvelope | null {
  if (!isRecord(value)
    || !Array.isArray(value.activityRecords)
    || !value.activityRecords.every(isActivityRecord)
    || !requiredCollections(resource).every((key) => Array.isArray(value[key]))) return null;
  const database = asDatabaseCandidate(value);
  if (!database) return null;
  return extractTuition360Resource(database, resource);
}
