import ky from "ky";
import type { buildStudentRows } from "./selectors";

export type StudentListRow = ReturnType<typeof buildStudentRows>[number];

export type StudentsListResponse = Readonly<{
  readonly items: readonly StudentListRow[];
  readonly nextCursor: string | null;
  readonly pageSize: number;
  readonly total: number;
}>;

export type StudentsListQuery = Readonly<{
  readonly cursor?: string | null;
  readonly limit?: number;
  readonly q?: string;
  readonly status?: "active" | "awaiting_action" | "completed";
}>;

/** Fetches one page of GET /api/students/list — see students-list-api.ts for the server side. */
export async function fetchStudentsList(query: StudentsListQuery): Promise<StudentsListResponse> {
  const searchParams: Record<string, string> = {};
  if (query.cursor) searchParams.cursor = query.cursor;
  if (query.limit) searchParams.limit = String(query.limit);
  if (query.q) searchParams.q = query.q;
  if (query.status) searchParams.status = query.status;
  return ky.get("/api/students/list", { searchParams }).json<StudentsListResponse>();
}

/**
 * Authoritative duplicate-name/DOB check backing the "Add student" / "Edit
 * student" forms. Additive to the best-effort optimistic check in
 * edu-track-service.ts — see worker/students-list-api.ts for why both exist.
 */
export async function checkStudentExists(name: string, dateOfBirth: string, excludeId?: string): Promise<boolean> {
  const searchParams: Record<string, string> = { name, dateOfBirth };
  if (excludeId) searchParams.excludeId = excludeId;
  const response = await ky.get("/api/students/exists", { searchParams }).json<{ exists: boolean }>();
  return response.exists;
}
