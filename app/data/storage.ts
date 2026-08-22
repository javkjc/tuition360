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
} from "../lib/domain/types";

/** The complete relational application state, storage-agnostic. */
export interface EduTrackDatabase {
  schools: School[];
  staffUsers: StaffUser[];
  students: Student[];
  guardians: Guardian[];
  assessmentDefinitions: AssessmentDefinition[];
  assessmentVersions: AssessmentVersion[];
  rubricDefinitions: RubricDefinition[];
  rubricVersions: RubricVersion[];
  curriculumDefinitions: CurriculumDefinition[];
  curriculumVersions: CurriculumVersion[];
  lessonTemplates: LessonTemplate[];
  enrolments: Enrolment[];
  lessonSessions: LessonSession[];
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
    assessmentDefinitions: [],
    assessmentVersions: [],
    rubricDefinitions: [],
    rubricVersions: [],
    curriculumDefinitions: [],
    curriculumVersions: [],
    lessonTemplates: [],
    enrolments: [],
    lessonSessions: [],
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
  save(database: EduTrackDatabase): void;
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

const PERSISTENCE_KEY = "edutrack-database-v1";

/**
 * Development adapter: memory-speed reads with a whole-database JSON snapshot
 * written through to localStorage. Deliberately small — production moves to
 * D1 behind the same StorageAdapter interface without UI changes.
 */
export class LocalSnapshotStorageAdapter implements StorageAdapter {
  private database: EduTrackDatabase | null = null;

  constructor(private fallback: StorageAdapter) {}

  load(): EduTrackDatabase {
    if (this.database) return this.database;
    if (typeof window === "undefined") return this.fallback.load();
    try {
      const raw = window.localStorage.getItem(PERSISTENCE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as EduTrackDatabase;
        if (parsed && Array.isArray(parsed.students)) {
          this.database = parsed;
          return parsed;
        }
      }
    } catch {
      // Corrupt snapshot: fall through to seed rather than crashing the app.
    }
    const seeded = this.fallback.load();
    this.database = seeded;
    return seeded;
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
}
