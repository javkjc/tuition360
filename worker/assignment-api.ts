import { EduTrackRepository } from "../app/data/repository";
import { MemoryStorageAdapter } from "../app/data/storage";
import {
  DomainError,
  EduTrackService,
  type CreateTakeHomeAssignmentInput,
  type UpdateTakeHomeAssignmentInput,
} from "../app/services/edu-track-service";
import type { ActivityRecord, TakeHomeAssignment } from "../app/lib/domain/types";
import { createApplicationRuntimeLogger, type ApplicationAuditEvent } from "@zeren/reusable-auth/integration";
import { authorizeTuition360Request, type Tuition360AuthEnvironment, type Tuition360AuthorizedRequest } from "./integration/access-control/route-guard";
import { applicationAuditStatement } from "./t1-api";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { InvalidDomainTransitionError } from "./domain-validation";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type JsonRecord = Record<string, unknown>;
type CreateAssignmentRequest = CreateTakeHomeAssignmentInput & { lessonSessionId: string };
type AssignmentAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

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

function entityRevision(body: JsonRecord | null): number | null {
  const value = body?.revision;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

function createInput(value: unknown): CreateAssignmentRequest | null {
  if (!isRecord(value)) return null;
  const lessonSessionId = stringValue(value.lessonSessionId);
  const title = value.title === undefined || value.title === null ? value.title ?? undefined : stringValue(value.title);
  const instructions = stringValue(value.instructions);
  const summary = value.summary === undefined || value.summary === null ? value.summary ?? undefined : stringValue(value.summary);
  const attachmentRef = value.attachmentRef === undefined || value.attachmentRef === null ? value.attachmentRef ?? undefined : stringValue(value.attachmentRef);
  if (!lessonSessionId || instructions === null || title === null || summary === null || attachmentRef === null) return null;
  return { lessonSessionId, title, instructions, summary, attachmentRef };
}

function updateInput(value: unknown): UpdateTakeHomeAssignmentInput | null {
  if (!isRecord(value)) return null;
  const input: UpdateTakeHomeAssignmentInput = { expectedRevision: 0 };
  if (value.title !== undefined) {
    if (value.title !== null && typeof value.title !== "string") return null;
    input.title = value.title;
  }
  if (value.instructions !== undefined) {
    if (typeof value.instructions !== "string") return null;
    input.instructions = value.instructions;
  }
  if (value.summary !== undefined) {
    if (value.summary !== null && typeof value.summary !== "string") return null;
    input.summary = value.summary;
  }
  if (value.attachmentRef !== undefined) {
    if (value.attachmentRef !== null && typeof value.attachmentRef !== "string") return null;
    input.attachmentRef = value.attachmentRef;
  }
  return input;
}

function isUpdateInput(value: CreateAssignmentRequest | UpdateTakeHomeAssignmentInput | number): value is UpdateTakeHomeAssignmentInput {
  return typeof value !== "number" && !("lessonSessionId" in value);
}

function isCreateInput(value: CreateAssignmentRequest | UpdateTakeHomeAssignmentInput | number): value is CreateAssignmentRequest {
  return typeof value !== "number" && "lessonSessionId" in value;
}

function assignmentSummary(assignment: TakeHomeAssignment): Readonly<Record<string, unknown>> {
  return { id: assignment.id, status: assignment.status, revision: assignment.revision };
}

function conflict(repository: D1EduTrackRepository): Promise<Response> {
  return repository.readResource("assignments").then((resource) => Response.json({ error: "resource_conflict", revision: resource.revision }, { status: 409 }));
}

function patchResponse(revision: number, assignments: readonly TakeHomeAssignment[], activityRecords: readonly ActivityRecord[]): Readonly<Record<string, unknown>> {
  return { resource: "assignments", revision, patch: { takeHomeAssignments: assignments, activityRecords } };
}

async function mutateAssignment(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  assignmentId: string | null,
  operation: "create" | "update" | "complete",
  input: CreateAssignmentRequest | UpdateTakeHomeAssignmentInput | number,
  expectedResourceRevision: number,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const lessonSessionId = operation === "create" && typeof input !== "number" && "lessonSessionId" in input ? input.lessonSessionId : null;
    const target = assignmentId ? await repository.getTakeHomeAssignment(assignmentId) : null;
    if (operation !== "create" && !target) return Response.json({ error: "assignment_not_found" }, { status: 404 });
    if (operation !== "create" && target && typeof input === "number" && target.status !== "completed" && input !== target.revision) return conflict(repository);
    const sourceId = lessonSessionId ?? target?.lessonSessionId;
    if (!sourceId) return Response.json({ error: "invalid_assignment_request" }, { status: 400 });
    const before = await repository.loadTakeHomeCommandSnapshot(sourceId);
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(before));
    const service = new EduTrackService(localRepository, authorization.staffId);
    if (operation === "create") {
      if (!lessonSessionId || !isCreateInput(input)) return Response.json({ error: "invalid_assignment_request" }, { status: 400 });
      await service.createTakeHomeAssignment(lessonSessionId, input);
    } else if (operation === "update") {
      if (!assignmentId || !isUpdateInput(input)) return Response.json({ error: "invalid_assignment_request" }, { status: 400 });
      await service.updateTakeHomeAssignment(assignmentId, input);
    } else {
      if (!assignmentId || typeof input !== "number") return Response.json({ error: "invalid_assignment_request" }, { status: 400 });
      await service.completeTakeHomeAssignment(assignmentId, input);
    }
    const after = localRepository.getSnapshot();
    const assignment = assignmentId
      ? after.takeHomeAssignments.find((item) => item.id === assignmentId) ?? null
      : after.takeHomeAssignments.find((item) => item.lessonSessionId === sourceId) ?? null;
    if (!assignment) throw new DomainError("Take-home assignment was not created");
    const previous = target;
    const changed = previous === null || JSON.stringify(previous) !== JSON.stringify(assignment);
    if (!changed) {
      const current = await repository.readResource("assignments");
      if (operation === "complete" && previous?.status === "completed") return Response.json(patchResponse(current.revision, [], []));
      if (current.revision !== expectedResourceRevision) return conflict(repository);
      return Response.json(patchResponse(current.revision, [], []));
    }
    const changedActivities = after.activityRecords.filter((record) => !before.activityRecords.some((item) => item.id === record.id));
    const audit: ApplicationAuditEvent = {
      action: operation === "create" ? "TAKE_HOME_CREATED" : operation === "update" ? "TAKE_HOME_UPDATED" : "TAKE_HOME_COMPLETED",
      category: "APPLICATION",
      outcome: "SUCCESS",
      target: { type: "take_home_assignment", id: assignment.id },
      before: previous ? assignmentSummary(previous) : { id: assignment.id, status: null, revision: null },
      after: assignmentSummary(assignment),
      metadata: { studentId: assignment.studentId, enrolmentId: assignment.enrolmentId, lessonSessionId: assignment.lessonSessionId },
    };
    const revisions = await repository.persistTakeHomeMutation({ assignment, activityRecords: changedActivities, expectedAssignmentRevision: expectedResourceRevision }, [applicationAuditStatement(environment, authorization, audit)]);
    if (revisions === null) return conflict(repository);
    return Response.json(patchResponse(revisions.get("assignments") ?? expectedResourceRevision + 1, [assignment], changedActivities));
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.take_home.mutation_failed",
      fields: { errorName: error instanceof Error ? error.name : "UnknownError", operation, ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "assignment_mutation_failed" }, { status: 500 });
  }
}

export function assignmentMutationPermissions(command: "create" | "update" | "complete"): readonly string[] {
  return command === "create" || command === "update" || command === "complete" ? ["assignments.manage"] : [];
}

export async function handleAssignmentRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  segments: readonly string[],
  authorizationOptions: AssignmentAuthorizationOptions = {},
): Promise<Response | null> {
  if (request.method === "PUT") return Response.json({ error: "resource_mutation_retired" }, { status: 410, headers: { Allow: "GET, POST, PATCH" } });
  const assignmentId = segments[0] ?? null;
  const command = segments[1] ?? null;
  if (request.method === "GET") {
    const authorization = await authorizeTuition360Request(request, environment, "assignments.read", authorizationOptions);
    if (authorization instanceof Response) return authorization;
    if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
    try {
      const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
      if (assignmentId && command) return Response.json({ error: "assignment_not_found" }, { status: 404 });
      if (assignmentId) {
        const assignment = await repository.getTakeHomeAssignment(assignmentId);
        return assignment ? Response.json({ assignment }) : Response.json({ error: "assignment_not_found" }, { status: 404 });
      }
      return Response.json(await repository.readResource("assignments"));
    } catch (error: unknown) {
      createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.take_home.read_failed", fields: { resource: "assignments", errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
      return Response.json({ error: "assignment_read_failed" }, { status: 500 });
    }
  }
  if (request.method === "POST") {
    if (!assignmentId && segments.length === 0) {
      const authorization = await authorizeTuition360Request(request, environment, "assignments.manage", { ...authorizationOptions, mutation: true });
      if (authorization instanceof Response) return authorization;
      const body = requestRecord(await request.json().catch(() => null));
      const revision = expectedRevision(body);
      const inputValue = body?.assignment;
      const input = createInput(inputValue);
      return revision !== null && input ? mutateAssignment(environment, authorization, null, "create", input, revision) : Response.json({ error: "invalid_assignment_request" }, { status: 400 });
    }
    if (assignmentId && command === "complete" && segments.length === 2) {
      const authorization = await authorizeTuition360Request(request, environment, "assignments.manage", { ...authorizationOptions, mutation: true });
      if (authorization instanceof Response) return authorization;
      const body = requestRecord(await request.json().catch(() => null));
      const resourceRevision = expectedRevision(body);
      const revision = entityRevision(body);
      return resourceRevision !== null && revision !== null ? mutateAssignment(environment, authorization, assignmentId, "complete", revision, resourceRevision) : Response.json({ error: "invalid_assignment_request" }, { status: 400 });
    }
  }
  if (request.method === "PATCH" && assignmentId && segments.length === 1) {
    const authorization = await authorizeTuition360Request(request, environment, "assignments.manage", { ...authorizationOptions, mutation: true });
    if (authorization instanceof Response) return authorization;
    const body = requestRecord(await request.json().catch(() => null));
    const resourceRevision = expectedRevision(body);
    const revision = entityRevision(body);
    const input = updateInput(body?.assignment);
    return resourceRevision !== null && revision !== null && input ? mutateAssignment(environment, authorization, assignmentId, "update", { ...input, expectedRevision: revision }, resourceRevision) : Response.json({ error: "invalid_assignment_request" }, { status: 400 });
  }
  return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
}
