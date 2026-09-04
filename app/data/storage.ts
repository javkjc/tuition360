import type {
  ActivityRecord,
  AssessmentDefinition,
  AssessmentSession,
  AssessmentVersion,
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
  TakeHomeAssignment,
} from "../lib/domain/types";

/** The complete relational application state, storage-agnostic. */
export interface EduTrackDatabase {
  schools: School[];
  staffUsers: StaffUser[];
  students: Student[];
  guardians: Guardian[];
  studentGuardians: StudentGuardian[];
  assessmentDefinitions: AssessmentDefinition[];
  assessmentVersions: AssessmentVersion[];
  rubricDefinitions: RubricDefinition[];
  rubricVersions: RubricVersion[];
  curriculumDefinitions: CurriculumDefinition[];
  curriculumVersions: CurriculumVersion[];
  lessonTemplates: LessonTemplate[];
  enrolments: Enrolment[];
  lessonSessions: LessonSession[];
  takeHomeAssignments: TakeHomeAssignment[];
  assessmentSessions: AssessmentSession[];
  reviews: Review[];
  reportVersions: ReportVersion[];
  reportShares: ReportShare[];
  parentDecisions: ParentDecision[];
  activityRecords: ActivityRecord[];
}

export function emptyDatabase(): EduTrackDatabase {
  return {
    schools: [],
    staffUsers: [],
    students: [],
    guardians: [],
    studentGuardians: [],
    assessmentDefinitions: [],
    assessmentVersions: [],
    rubricDefinitions: [],
    rubricVersions: [],
    curriculumDefinitions: [],
    curriculumVersions: [],
    lessonTemplates: [],
    enrolments: [],
    lessonSessions: [],
    takeHomeAssignments: [],
    assessmentSessions: [],
    reviews: [],
    reportVersions: [],
    reportShares: [],
    parentDecisions: [],
    activityRecords: [],
  };
}

/**
 * Storage boundary. Implementations may be in-memory, localStorage-backed or
 * Cloudflare D1 — UI and services never know which one is active.
 */
export interface StorageAdapter {
  load(): EduTrackDatabase;
  save(database: EduTrackDatabase): void | Promise<boolean>;
}

const DATABASE_COLLECTION_KEYS = [
  "schools",
  "staffUsers",
  "students",
  "guardians",
  "studentGuardians",
  "assessmentDefinitions",
  "assessmentVersions",
  "rubricDefinitions",
  "rubricVersions",
  "curriculumDefinitions",
  "curriculumVersions",
  "lessonTemplates",
  "enrolments",
  "lessonSessions",
  "takeHomeAssignments",
  "assessmentSessions",
  "reviews",
  "reportVersions",
  "reportShares",
  "parentDecisions",
  "activityRecords",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isEduTrackDatabase(value: unknown): value is EduTrackDatabase {
  if (!isRecord(value)) return false;
  return DATABASE_COLLECTION_KEYS.every((key) => Array.isArray(value[key]));
}

/** Plain in-memory adapter; the default for tests and SSR-safe first render. */
export class MemoryStorageAdapter implements StorageAdapter {
  constructor(private database: EduTrackDatabase = emptyDatabase()) {}

  load(): EduTrackDatabase {
    return this.database;
  }

  save(database: EduTrackDatabase): void {
    this.database = database;
  }
}

const PERSISTENCE_KEY = "tuition360-demo-database-v1";

/**
 * Development adapter: SSR-safe seed reads with a whole-database JSON
 * snapshot written through to localStorage. The persisted snapshot is loaded
 * explicitly after hydration so the first client render matches SSR markup.
 */
export class LocalSnapshotStorageAdapter implements StorageAdapter {
  private database: EduTrackDatabase | null = null;

  constructor(private fallback: StorageAdapter) {}

  load(): EduTrackDatabase {
    if (this.database) return this.database;
    this.database = this.fallback.load();
    return this.database;
  }

  hydrateFromLocalStorage(): EduTrackDatabase {
    if (typeof window === "undefined") return this.load();
    try {
      const raw = window.localStorage.getItem(PERSISTENCE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isEduTrackDatabase(parsed)) {
          this.database = parsed;
          return parsed;
        }
      }
    } catch {
      // Corrupt snapshot: fall through to seed rather than crashing the app.
    }
    return this.load();
  }

  save(database: EduTrackDatabase): void {
    this.database = database;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(PERSISTENCE_KEY, JSON.stringify(database));
    } catch {
      // Storage unavailable (private mode / quota): keep memory state only.
    }
  }

  reset(database: EduTrackDatabase): void {
    this.save(database);
  }
}
