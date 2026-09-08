import { EduTrackRepository } from "../app/data/repository";
import { MemoryStorageAdapter } from "../app/data/storage";
import {
  DomainError,
  EduTrackService,
  type AddTakeHomeNoteInput,
  type EditTakeHomeNoteInput,
} from "../app/services/edu-track-service";
import type { ActivityRecord, TakeHomeNote } from "../app/lib/domain/types";
import { createApplicationRuntimeLogger, type ApplicationAuditEvent } from "@zeren/reusable-auth/integration";
import { authorizeTuition360Request, type Tuition360AuthEnvironment, type Tuition360AuthorizedRequest } from "./integration/access-control/route-guard";
import { applicationAuditStatement } from "./t1-api";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { InvalidDomainTransitionError } from "./domain-validation";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type JsonRecord = Record<string, unknown>;
type CreateNoteRequest = AddTakeHomeNoteInput & { lessonSessionId: string };
type NoteAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function requestRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function expectedRevision(body: JsonRecord | null): number | null {
  const value = body?.expectedRevision;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function createInput(value: unknown): CreateNoteRequest | null {
  if (!isRecord(value)) return null;
  const lessonSessionId = stringValue(value.lessonSessionId);
  const note = stringValue(value.note);
  if (!lessonSessionId || note === null) return null;
  return { lessonSessionId, note };
}

function updateInput(value: unknown): EditTakeHomeNoteInput | null {
  if (!isRecord(value)) return null;
  const note = stringValue(value.note);
  return note === null ? null : { note };
}

function noteSummary(note: TakeHomeNote): Readonly<Record<string, unknown>> {
  return { id: note.id, note: note.note };
}

function conflict(repository: D1EduTrackRepository): Promise<Response> {
  return repository.readResource("assignments").then((resource) => Response.json({ error: "resource_conflict", revision: resource.revision }, { status: 409 }));
}

function patchResponse(revision: number, notes: readonly TakeHomeNote[], activityRecords: readonly ActivityRecord[]): Readonly<Record<string, unknown>> {
  return { resource: "assignments", revision, patch: { takeHomeNotes: notes, activityRecords } };
}

async function mutateNote(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  noteId: string | null,
  operation: "create" | "update",
  input: CreateNoteRequest | EditTakeHomeNoteInput,
  expectedResourceRevision: number,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const lessonSessionId = operation === "create" && "lessonSessionId" in input ? input.lessonSessionId : null;
    const target = noteId ? await repository.getTakeHomeNote(noteId) : null;
    if (operation !== "create" && !target) return Response.json({ error: "assignment_not_found" }, { status: 404 });
    const sourceId = lessonSessionId ?? target?.lessonSessionId;
    if (!sourceId) return Response.json({ error: "invalid_assignment_request" }, { status: 400 });
    const before = await repository.loadTakeHomeCommandSnapshot(sourceId);
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    const service = new EduTrackService(localRepository, authorization.staffId);
    if (operation === "create") {
      if (!lessonSessionId) return Response.json({ error: "invalid_assignment_request" }, { status: 400 });
      await service.addTakeHomeNote(lessonSessionId, input as AddTakeHomeNoteInput);
    } else {
      if (!noteId) return Response.json({ error: "invalid_assignment_request" }, { status: 400 });
      await service.editTakeHomeNote(noteId, input as EditTakeHomeNoteInput);
    }
    const after = localRepository.getSnapshot();
    const note = noteId
      ? after.takeHomeNotes.find((item) => item.id === noteId) ?? null
      : after.takeHomeNotes.find((item) => item.lessonSessionId === sourceId) ?? null;
    if (!note) throw new DomainError("Take-home note was not created");
    const previous = target;
    const changed = previous === null || JSON.stringify(previous) !== JSON.stringify(note);
    if (!changed) {
      const current = await repository.readResource("assignments");
      if (current.revision !== expectedResourceRevision) return conflict(repository);
      return Response.json(patchResponse(current.revision, [], []));
    }
    const changedActivities = after.activityRecords.filter((record) => !before.activityRecords.some((item) => item.id === record.id));
    const audit: ApplicationAuditEvent = {
      action: operation === "create" ? "TAKE_HOME_NOTE_CREATED" : "TAKE_HOME_NOTE_UPDATED",
      category: "APPLICATION",
      outcome: "SUCCESS",
      target: { type: "take_home_note", id: note.id },
      before: previous ? noteSummary(previous) : { id: note.id, note: null },
      after: noteSummary(note),
      metadata: { studentId: note.studentId, enrolmentId: note.enrolmentId, lessonSessionId: note.lessonSessionId },
    };
    const revisions = await repository.persistTakeHomeMutation({ note, activityRecords: changedActivities, expectedAssignmentRevision: expectedResourceRevision }, [applicationAuditStatement(environment, authorization, audit)]);
    if (revisions === null) return conflict(repository);
    return Response.json(patchResponse(revisions.get("assignments") ?? expectedResourceRevision + 1, [note], changedActivities));
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.take_home_note.mutation_failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", operation, ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "assignment_mutation_failed" }, { status: 500 });
  }
}

export function takeHomeNoteMutationPermissions(command: "create" | "update"): readonly string[] {
  return command === "create" || command === "update" ? ["take_home_notes.manage"] : [];
}

export async function handleTakeHomeNoteRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  segments: readonly string[],
  authorizationOptions: NoteAuthorizationOptions = {},
): Promise<Response | null> {
  if (request.method === "PUT") return Response.json({ error: "resource_mutation_retired" }, { status: 410, headers: { Allow: "GET, POST, PATCH" } });
  const noteId = segments[0] ?? null;
  const command = segments[1] ?? null;
  if (request.method === "GET") {
    const authorization = await authorizeTuition360Request(request, environment, "take_home_notes.read", authorizationOptions);
    if (authorization instanceof Response) return authorization;
    if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
    try {
      const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
      if (noteId && command) return Response.json({ error: "assignment_not_found" }, { status: 404 });
      if (noteId) {
        const note = await repository.getTakeHomeNote(noteId);
        return note ? Response.json({ note }) : Response.json({ error: "assignment_not_found" }, { status: 404 });
      }
      return Response.json(await repository.readResource("assignments"));
    } catch (error: unknown) {
      createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.take_home_note.read_failed", fields: { resource: "assignments", errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
      return Response.json({ error: "assignment_read_failed" }, { status: 500 });
    }
  }
  if (request.method === "POST" && !noteId && segments.length === 0) {
    const authorization = await authorizeTuition360Request(request, environment, "take_home_notes.manage", { ...authorizationOptions, mutation: true });
    if (authorization instanceof Response) return authorization;
    const body = requestRecord(await request.json().catch(() => null));
    const revision = expectedRevision(body);
    const input = createInput(body?.note);
    return revision !== null && input ? mutateNote(environment, authorization, null, "create", input, revision) : Response.json({ error: "invalid_assignment_request" }, { status: 400 });
  }
  if (request.method === "PATCH" && noteId && segments.length === 1) {
    const authorization = await authorizeTuition360Request(request, environment, "take_home_notes.manage", { ...authorizationOptions, mutation: true });
    if (authorization instanceof Response) return authorization;
    const body = requestRecord(await request.json().catch(() => null));
    const resourceRevision = expectedRevision(body);
    const input = updateInput(body?.note);
    return resourceRevision !== null && input ? mutateNote(environment, authorization, noteId, "update", input, resourceRevision) : Response.json({ error: "invalid_assignment_request" }, { status: 400 });
  }
  return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
}
