import ky, { HTTPError } from "ky";
import {
  extractTuition360Resource,
  mergeTuition360Resource,
  parseTuition360ResourcePayload,
  TUITION360_RESOURCES,
  type Tuition360Resource,
  type Tuition360ResourceEnvelope,
} from "./api-contract";
import type { EduTrackDatabase, StorageAdapter } from "./storage";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseResourceResponse(resource: Tuition360Resource, value: unknown): Readonly<{
  readonly revision: number;
  readonly envelope: Tuition360ResourceEnvelope;
}> | null {
  if (!isRecord(value)) return null;
  const revision = value.revision;
  const envelope = parseTuition360ResourcePayload(resource, value.payload);
  return typeof revision === "number" && Number.isInteger(revision) && revision >= 0 && envelope
    ? { revision, envelope }
    : null;
}

function domainPayload(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "activityRecords"));
}

function resourceChanged(before: EduTrackDatabase, after: EduTrackDatabase, resource: Tuition360Resource): boolean {
  const previous = extractTuition360Resource(before, resource);
  const next = extractTuition360Resource(after, resource);
  return JSON.stringify(domainPayload(previous.payload)) !== JSON.stringify(domainPayload(next.payload));
}

type StudentLinkCommand = Readonly<{
  readonly path: string;
  readonly method: "POST" | "DELETE";
  readonly json: unknown;
}>;

export class RemoteStorageAdapter implements StorageAdapter {
  private database: EduTrackDatabase;
  private readonly revisions = new Map<Tuition360Resource, number>();
  private pendingWrite: Promise<void> = Promise.resolve();
  private lastError: Error | null = null;

  constructor(private readonly fallback: StorageAdapter) {
    this.database = fallback.load();
    for (const resource of TUITION360_RESOURCES) this.revisions.set(resource, 0);
  }

  load(): EduTrackDatabase {
    return this.database;
  }

  save(database: EduTrackDatabase): void {
    const previous = this.database;
    this.database = database;
    const changedResources = TUITION360_RESOURCES.filter((resource) => resourceChanged(previous, database, resource));
    this.pendingWrite = this.pendingWrite
      .then(async () => {
        let current = previous;
        for (const resource of changedResources) {
          const response = await this.flushResource(current, database, resource);
          current = mergeTuition360Resource(current, response.envelope);
        }
        this.database = current;
      })
      .catch((error: unknown) => {
        this.lastError = error instanceof Error ? error : new Error("Production resource persistence failed");
      });
  }

  async hydrate(): Promise<boolean> {
    try {
      const responses = await Promise.all(TUITION360_RESOURCES.map(async (resource) => {
        const value: unknown = await ky.get(`/api/${resource}`).json<unknown>();
        const parsed = parseResourceResponse(resource, value);
        if (!parsed) throw new Error(`Invalid ${resource} resource response`);
        return parsed;
      }));
      let database = this.fallback.load();
      for (const [index, resource] of TUITION360_RESOURCES.entries()) {
        const response = responses[index];
        if (!response) throw new Error(`Missing ${resource} resource response`);
        this.revisions.set(resource, response.revision);
        database = mergeTuition360Resource(database, response.envelope);
      }
      this.database = database;
      this.lastError = null;
      return true;
    } catch (error: unknown) {
      this.lastError = error instanceof HTTPError
        ? new Error("Production resource request failed")
        : error instanceof Error
          ? error
          : new Error("Production resource request failed");
      return false;
    }
  }

  getLastError(): Error | null {
    return this.lastError;
  }

  private async flushResource(before: EduTrackDatabase, database: EduTrackDatabase, resource: Tuition360Resource): Promise<Readonly<{ readonly revision: number; readonly envelope: Tuition360ResourceEnvelope }>> {
    const expectedRevision = this.revisions.get(resource) ?? 0;
    if (resource === "students") return this.flushStudents(before, database, expectedRevision);
    if (resource === "enrolments") return this.flushEnrolments(before, database, expectedRevision);
    const payload = extractTuition360Resource(database, resource).payload;
    const value: unknown = await ky.put(`/api/${resource}`, {
      json: { expectedRevision, payload },
    }).json<unknown>();
    const parsed = parseResourceResponse(resource, value);
    if (!parsed) throw new Error(`Invalid ${resource} resource save response`);
    this.revisions.set(resource, parsed.revision);
    this.lastError = null;
    return parsed;
  }

  private async flushStudents(before: EduTrackDatabase, after: EduTrackDatabase, expectedRevision: number): Promise<Readonly<{ readonly revision: number; readonly envelope: Tuition360ResourceEnvelope }>> {
    const previousStudents = new Map(before.students.map((student) => [student.id, student]));
    const nextStudent = after.students.find((student) => !previousStudents.has(student.id));
    if (nextStudent) return this.flushCommand("/api/students", "POST", { student: studentCreatePayload(nextStudent) }, "students", expectedRevision);
    const changedStudent = after.students.find((student) => JSON.stringify(previousStudents.get(student.id)) !== JSON.stringify(student));
    if (changedStudent) return this.flushCommand(`/api/students/${changedStudent.id}`, "PATCH", { student: studentUpdatePayload(changedStudent) }, "students", expectedRevision);

    const previousGuardians = new Map(before.guardians.map((guardian) => [guardian.id, guardian]));
    const nextGuardian = after.guardians.find((guardian) => !previousGuardians.has(guardian.id));
    if (nextGuardian) {
      const link = after.studentGuardians.find((item) => item.guardianId === nextGuardian.id);
      if (!link) throw new Error("New guardian is not linked to a student");
      return this.flushCommand(`/api/students/${link.studentId}/guardians`, "POST", { guardian: guardianCreatePayload(nextGuardian, link.isPrimary) }, "students", expectedRevision);
    }
    const changedGuardian = after.guardians.find((guardian) => JSON.stringify(previousGuardians.get(guardian.id)) !== JSON.stringify(guardian));
    if (changedGuardian) {
      const link = after.studentGuardians.find((item) => item.guardianId === changedGuardian.id);
      const studentId = link?.studentId ?? changedGuardian.studentId;
      if (!studentId) throw new Error("Updated guardian is not linked to a student");
      return this.flushCommand(`/api/students/${studentId}/guardians/${changedGuardian.id}`, "PATCH", { guardian: guardianUpdatePayload(changedGuardian) }, "students", expectedRevision);
    }

    const previousLinks = new Map(before.studentGuardians.map((link) => [`${link.studentId}:${link.guardianId}`, link]));
    const nextLink = after.studentGuardians.find((link) => !previousLinks.has(`${link.studentId}:${link.guardianId}`));
    if (nextLink) return this.flushCommand(`/api/students/${nextLink.studentId}/guardians/${nextLink.guardianId}`, "POST", { isPrimary: nextLink.isPrimary }, "students", expectedRevision);
    const changedLinks: StudentLinkCommand[] = after.studentGuardians
      .filter((link) => JSON.stringify(previousLinks.get(`${link.studentId}:${link.guardianId}`)) !== JSON.stringify(link))
      .map((link): StudentLinkCommand => ({
        path: `/api/students/${link.studentId}/guardians/${link.guardianId}`,
        method: "POST",
        json: { isPrimary: link.isPrimary },
      }));
    const removedLink = before.studentGuardians.find((link) => !after.studentGuardians.some((candidate) => candidate.studentId === link.studentId && candidate.guardianId === link.guardianId));
    if (removedLink) return this.flushCommand(`/api/students/${removedLink.studentId}/guardians/${removedLink.guardianId}`, "DELETE", undefined, "students", expectedRevision);
    const promotedLink = changedLinks.find((link) => isRecord(link.json) && link.json.isPrimary === true);
    if (promotedLink) return this.flushCommand(promotedLink.path, promotedLink.method, promotedLink.json, "students", expectedRevision);
    const changedLink = changedLinks[0];
    if (changedLink) return this.flushCommand(changedLink.path, changedLink.method, changedLink.json, "students", expectedRevision);
    throw new Error("Student resource changed without a supported domain mutation");
  }

  private async flushEnrolments(before: EduTrackDatabase, after: EduTrackDatabase, expectedRevision: number): Promise<Readonly<{ readonly revision: number; readonly envelope: Tuition360ResourceEnvelope }>> {
    const previousEnrolments = new Map(before.enrolments.map((enrolment) => [enrolment.id, enrolment]));
    const nextEnrolment = after.enrolments.find((enrolment) => !previousEnrolments.has(enrolment.id));
    if (nextEnrolment) {
      const version = after.curriculumVersions.find((item) => item.id === nextEnrolment.curriculumVersionId);
      if (!version) throw new Error("New enrolment has no curriculum version");
      return this.flushCommand("/api/enrolments", "POST", { enrolment: { studentId: nextEnrolment.studentId, curriculumId: version.definitionId, curriculumVersionId: nextEnrolment.curriculumVersionId, teacherId: nextEnrolment.teacherId, startDate: nextEnrolment.startDate } }, "enrolments", expectedRevision);
    }
    const changedEnrolment = after.enrolments.find((enrolment) => JSON.stringify(previousEnrolments.get(enrolment.id)) !== JSON.stringify(enrolment));
    if (changedEnrolment) return this.flushCommand(`/api/enrolments/${changedEnrolment.id}`, "PATCH", { enrolment: { status: changedEnrolment.status, startDate: changedEnrolment.startDate, expectedCompletionDate: changedEnrolment.expectedCompletionDate } }, "enrolments", expectedRevision);
    throw new Error("Enrolment resource changed without a supported domain mutation");
  }

  private async flushCommand(path: string, method: "POST" | "PATCH" | "DELETE", json: unknown, resource: Tuition360Resource, expectedRevision: number): Promise<Readonly<{ readonly revision: number; readonly envelope: Tuition360ResourceEnvelope }>> {
    const commandBody = isRecord(json) ? { ...json, expectedRevision } : { expectedRevision };
    const value: unknown = await ky(path, { method, json: commandBody }).json<unknown>();
    const parsed = parseResourceResponse(resource, value);
    if (!parsed) throw new Error(`Invalid ${resource} command response`);
    this.revisions.set(resource, parsed.revision);
    this.lastError = null;
    return parsed;
  }
}

function studentCreatePayload(student: EduTrackDatabase["students"][number]) {
  return { name: student.name, dateOfBirth: student.dateOfBirth, schoolLevel: student.schoolLevel, assignedTeacherId: student.assignedTeacherId, notes: student.notes };
}

function studentUpdatePayload(student: EduTrackDatabase["students"][number]) {
  return { ...studentCreatePayload(student), status: student.status };
}

function guardianCreatePayload(guardian: EduTrackDatabase["guardians"][number], isPrimary: boolean) {
  return { name: guardian.name, relationship: guardian.relationship, email: guardian.email, phone: guardian.phone, isPrimary };
}

function guardianUpdatePayload(guardian: EduTrackDatabase["guardians"][number]) {
  return { name: guardian.name, relationship: guardian.relationship, email: guardian.email, phone: guardian.phone };
}
