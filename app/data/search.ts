import type { EduTrackDatabase } from "./storage";
import type { Student } from "../lib/domain/types";
import { studentStatusLabel } from "../lib/domain/status-labels";

/**
 * The N5 global-search contract, shared between the real server endpoint
 * (worker/search-api.ts) and its demo-mode client-side counterpart below —
 * one definition of "what a valid query looks like" and "how many results
 * per group," not two that could silently drift apart.
 */
export const SEARCH_MIN_QUERY_LENGTH = 2;
export const SEARCH_MAX_QUERY_LENGTH = 100;
export const SEARCH_RESULTS_PER_GROUP = 8;

export interface SearchStudentResult {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly href: string;
}

export interface SearchGuardianResult {
  readonly id: string;
  readonly name: string;
  readonly relationship: string;
  readonly studentId: string | null;
  readonly studentName: string | null;
  readonly href: string | null;
}

export interface SearchCurriculumResult {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly href: string;
}

export interface SearchReportResult {
  readonly id: string;
  readonly studentId: string;
  readonly studentName: string | null;
  readonly displayType: string;
  readonly publishedAt: string;
  readonly href: string;
}

export interface SearchResultGroups {
  readonly students: readonly SearchStudentResult[];
  readonly guardians: readonly SearchGuardianResult[];
  readonly curricula: readonly SearchCurriculumResult[];
  readonly reports: readonly SearchReportResult[];
}

export interface GlobalSearchResponse {
  readonly query: string;
  readonly groups: SearchResultGroups;
}

export function normalizeSearchQuery(raw: string): string {
  return raw.trim();
}

export function isSearchQueryValid(q: string): boolean {
  return q.length >= SEARCH_MIN_QUERY_LENGTH && q.length <= SEARCH_MAX_QUERY_LENGTH;
}

const EMPTY_RESULTS: SearchResultGroups = { students: [], guardians: [], curricula: [], reports: [] };

/** Case-insensitive substring match — mirrors SQLite LIKE's own ASCII case-folding (see likePattern() in the repository); Unicode text is matched case-sensitively there, so this uses the same simple `.toLowerCase()` comparison rather than a fancier client-side match the server can't reproduce. */
function matchesQuery(haystack: string, query: string): boolean {
  return haystack.toLowerCase().includes(query.toLowerCase());
}

function byNameThenId<T extends { name: string; id: string }>(left: T, right: T): number {
  return left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
}

/**
 * Demo-mode counterpart to GET /api/search (worker/search-api.ts) — same
 * shape, same per-group cap, same query-length contract, computed
 * client-side over the already-fully-loaded demo snapshot instead of SQL.
 * Demo mode has no real per-role permission enforcement (matches
 * `visibleWorkQueueForClient`'s own documented convention in work-queue.ts),
 * so unlike the server this does not gate any group by permission.
 */
export function searchEduTrackDatabase(db: EduTrackDatabase, rawQuery: string): SearchResultGroups {
  const q = normalizeSearchQuery(rawQuery);
  if (!isSearchQueryValid(q)) return EMPTY_RESULTS;

  const students = db.students
    .filter((student) => matchesQuery(student.name, q) || matchesQuery(student.id, q))
    .sort(byNameThenId)
    .slice(0, SEARCH_RESULTS_PER_GROUP)
    .map((student) => ({ id: student.id, name: student.name, status: studentStatusLabel(student.status), href: `/students/${student.id}` }));

  const primaryStudentByGuardianId = new Map<string, Student>();
  for (const link of db.studentGuardians) {
    if (!link.isPrimary) continue;
    const student = db.students.find((item) => item.id === link.studentId);
    if (student) primaryStudentByGuardianId.set(link.guardianId, student);
  }
  const guardians = db.guardians
    .filter((guardian) => matchesQuery(guardian.name, q))
    .sort(byNameThenId)
    .slice(0, SEARCH_RESULTS_PER_GROUP)
    .map((guardian) => {
      const student = primaryStudentByGuardianId.get(guardian.id) ?? null;
      return {
        id: guardian.id,
        name: guardian.name,
        relationship: guardian.relationship,
        studentId: student?.id ?? null,
        studentName: student?.name ?? null,
        href: student ? `/students/${student.id}` : null,
      };
    });

  const curricula = db.curriculumDefinitions
    .filter((definition) => matchesQuery(definition.name, q) || matchesQuery(definition.code, q))
    .sort(byNameThenId)
    .slice(0, SEARCH_RESULTS_PER_GROUP)
    .map((definition) => ({ id: definition.id, name: definition.name, code: definition.code, href: `/curriculum/${definition.id}` }));

  const matchingStudentIds = new Set(db.students.filter((student) => matchesQuery(student.name, q)).map((student) => student.id));
  const reports = db.reportVersions
    .filter((report) => report.status === "current" && matchingStudentIds.has(report.studentId))
    .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt) || left.id.localeCompare(right.id))
    .slice(0, SEARCH_RESULTS_PER_GROUP)
    .map((report) => {
      const student = db.students.find((item) => item.id === report.studentId) ?? null;
      return {
        id: report.id,
        studentId: report.studentId,
        studentName: student?.name ?? null,
        displayType: report.displayType,
        publishedAt: report.publishedAt,
        href: `/reports/${report.id}`,
      };
    });

  return { students, guardians, curricula, reports };
}
