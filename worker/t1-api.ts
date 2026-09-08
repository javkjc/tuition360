import {
  extractTuition360Resource,
  type Tuition360Resource,
  type Tuition360ResourceResponse,
} from "../app/data/api-contract";
import { MemoryStorageAdapter } from "../app/data/storage";
import { EduTrackRepository } from "../app/data/repository";
import {
  DomainError,
  EduTrackService,
  type CreateEnrolmentInput,
  type CreateGuardianInput,
  type CreateStudentInput,
  type UpdateEnrolmentInput,
  type UpdateGuardianInput,
  type UpdateStudentInput,
} from "../app/services/edu-track-service";
import {
  createApplicationRuntimeLogger,
  type ApplicationAuditEvent,
} from "@zeren/reusable-auth/integration";
import type { AccessIdentityConfiguration, D1PreparedStatementLike } from "@zeren/reusable-auth/auth";
import { createAuditLogger } from "@zeren/reusable-auth/logging";
import { authorizeTuition360Request, type Tuition360AuthEnvironment, type Tuition360AuthorizedRequest } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields, type Tuition360D1Statement } from "./repositories/d1-edutrack-repository";
import { InvalidDomainTransitionError } from "./domain-validation";
import type { EnrolmentStatus, StudentStatus } from "../app/lib/domain/types";
import { studentMutationValidationError } from "../app/lib/domain/student-validation";
import { guardianMutationValidationError } from "../app/lib/domain/guardian-validation";

type JsonRecord = Record<string, unknown>;
type T1AuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function optionalString(value: unknown): string | undefined {
  return value === undefined ? undefined : stringValue(value) ?? undefined;
}

function requestRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function commandValue(body: JsonRecord | null, key: string): JsonRecord | null {
  return body && isRecord(body[key]) ? body[key] : null;
}

function expectedRevision(body: JsonRecord | null): number | null {
  const value = body?.expectedRevision;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function createStudentInput(value: JsonRecord | null): CreateStudentInput | null {
  if (!value) return null;
  const name = stringValue(value.name);
  const dateOfBirth = stringValue(value.dateOfBirth);
  const schoolLevel = stringValue(value.schoolLevel);
  const assignedTeacherId = stringValue(value.assignedTeacherId);
  const notes = stringValue(value.notes);
  if (name === null || dateOfBirth === null || schoolLevel === null || assignedTeacherId === null || notes === null) return null;
  if (studentMutationValidationError({ name, schoolLevel, notes })) return null;
  return { name, dateOfBirth, schoolLevel, assignedTeacherId, notes };
}

function updateStudentInput(value: JsonRecord | null): UpdateStudentInput | null {
  if (!value) return null;
  const input: UpdateStudentInput = {};
  if (value.name !== undefined) input.name = stringValue(value.name) ?? "";
  if (value.dateOfBirth !== undefined) input.dateOfBirth = stringValue(value.dateOfBirth) ?? "";
  if (value.schoolLevel !== undefined) input.schoolLevel = stringValue(value.schoolLevel) ?? "";
  if (value.assignedTeacherId !== undefined) input.assignedTeacherId = stringValue(value.assignedTeacherId) ?? "";
  if (value.notes !== undefined) input.notes = stringValue(value.notes) ?? "";
  if (value.status !== undefined) {
    const status = stringValue(value.status);
    if (status === null || !isStudentStatus(status)) return null;
    input.status = status;
  }
  if (studentMutationValidationError({ name: input.name ?? "", schoolLevel: input.schoolLevel ?? "", notes: input.notes ?? "" })) return null;
  return input;
}

function createGuardianInput(value: JsonRecord | null): CreateGuardianInput | null {
  if (!value) return null;
  const name = stringValue(value.name);
  const relationship = stringValue(value.relationship);
  const email = stringValue(value.email);
  const phone = stringValue(value.phone);
  const isPrimary = value.isPrimary;
  if (name === null || relationship === null || email === null || phone === null || typeof isPrimary !== "boolean") return null;
  if (guardianMutationValidationError({ name, relationship, email, phone })) return null;
  return { name, relationship, email, phone, isPrimary };
}

function updateGuardianInput(value: JsonRecord | null): UpdateGuardianInput | null {
  if (!value) return null;
  const input: UpdateGuardianInput = {};
  if (value.name !== undefined) input.name = stringValue(value.name) ?? "";
  if (value.relationship !== undefined) input.relationship = stringValue(value.relationship) ?? "";
  if (value.email !== undefined) input.email = stringValue(value.email) ?? "";
  if (value.phone !== undefined) input.phone = stringValue(value.phone) ?? "";
  if (guardianMutationValidationError({ name: input.name ?? "", relationship: input.relationship ?? "", email: input.email ?? "", phone: input.phone ?? "" })) return null;
  return input;
}

function createEnrolmentInput(value: JsonRecord | null): CreateEnrolmentInput | null {
  if (!value) return null;
  const studentId = stringValue(value.studentId);
  const curriculumId = stringValue(value.curriculumId);
  const curriculumVersionId = stringValue(value.curriculumVersionId);
  const teacherId = optionalString(value.teacherId);
  const startDate = value.startDate === null ? null : stringValue(value.startDate);
  return studentId !== null && curriculumId !== null && curriculumVersionId !== null && startDate !== undefined && startDate !== null
    ? { studentId, curriculumId, curriculumVersionId, ...(teacherId === undefined ? {} : { teacherId }), startDate }
    : studentId !== null && curriculumId !== null && curriculumVersionId !== null && startDate === null
      ? { studentId, curriculumId, curriculumVersionId, ...(teacherId === undefined ? {} : { teacherId }), startDate: null }
      : null;
}

function updateEnrolmentInput(value: JsonRecord | null): UpdateEnrolmentInput | null {
  if (!value) return null;
  const input: UpdateEnrolmentInput = {};
  if (value.status !== undefined) {
    const status = stringValue(value.status);
    if (status === null) return null;
    if (!isEnrolmentStatus(status)) return null;
    input.status = status;
  }
  if (value.startDate !== undefined) input.startDate = value.startDate === null ? null : stringValue(value.startDate) ?? "";
  if (value.expectedCompletionDate !== undefined) input.expectedCompletionDate = value.expectedCompletionDate === null ? null : stringValue(value.expectedCompletionDate) ?? "";
  return input;
}

function conflict(revision: number): Response {
  return Response.json({ error: "resource_conflict", revision }, { status: 409 });
}

function mutationEvent(action: string, targetType: string, targetId: string, before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>): ApplicationAuditEvent {
  return {
    action,
    category: "APPLICATION",
    outcome: "SUCCESS",
    target: { type: targetType, id: targetId },
    before,
    after,
  };
}

function entitySummary(resource: Tuition360Resource, payload: unknown, targetType: string, targetId: string): Readonly<Record<string, unknown>> {
  const collection = targetType === "student" ? "students" : targetType === "guardian" ? "guardians" : "enrolments";
  const records = isRecord(payload) && Array.isArray(payload[collection]) ? payload[collection] : [];
  const entity = records.find((value) => isRecord(value) && value.id === targetId);
  if (!isRecord(entity)) return { resource, targetId, exists: false };
  const fields = ["id", "status", "name", "schoolLevel", "dateOfBirth", "assignedTeacherId", "studentId", "curriculumVersionId", "startDate", "expectedCompletionDate", "completedAt"];
  return {
    resource,
    targetId,
    exists: true,
    state: Object.fromEntries(fields.flatMap((field) => field in entity ? [[field, entity[field]] as const] : [])),
  };
}

function isNativeD1Statement(value: D1PreparedStatementLike): value is Tuition360D1Statement {
  return "raw" in value && typeof value.raw === "function";
}

export function applicationAuditStatement(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  event: ApplicationAuditEvent,
): Tuition360D1Statement {
  if (!environment.DB) throw new Error("Production database is required for application audit");
  const statement = createAuditLogger(environment.DB, { requestId: authorization.requestId }).statement({
    actor: {
      userId: authorization.actor.id,
      ...(authorization.actor.displayName === null ? {} : { label: authorization.actor.displayName }),
      email: authorization.actor.email,
    },
    action: event.action,
    category: event.category,
    source: "APPLICATION",
    outcome: event.outcome,
    target: event.target,
    ...(event.before === undefined ? {} : { before: event.before }),
    ...(event.after === undefined ? {} : { after: event.after }),
    ...(event.metadata === undefined ? {} : { metadata: event.metadata }),
  });
  if (!isNativeD1Statement(statement)) throw new Error("Audit repository returned a non-D1 statement");
  return statement;
}

async function mutateResource(
  request: Request,
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  resource: Tuition360Resource,
  action: string,
  targetType: string,
  targetId: string,
  body: JsonRecord | null,
  mutate: (service: EduTrackService) => unknown,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const requestedRevision = expectedRevision(body);
  if (requestedRevision === null) return Response.json({ error: "invalid_revision" }, { status: 400 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.readResource(resource);
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(await repository.load()));
    const result = mutate(new EduTrackService(localRepository, authorization.staffId));
    const after = extractTuition360Resource(localRepository.getSnapshot(), resource);
    const resultId = auditResult(result).id;
    const effectiveTargetId = typeof resultId === "string" ? resultId : targetId;
    const audit = mutationEvent(action, targetType, effectiveTargetId, entitySummary(resource, before.payload, targetType, effectiveTargetId), entitySummary(resource, after.payload, targetType, effectiveTargetId));
    const revision = await repository.replaceResource(after, requestedRevision, [applicationAuditStatement(environment, authorization, audit)]);
    if (revision === null) return conflict((await repository.readResource(resource)).revision);
    const response: Tuition360ResourceResponse = { resource, revision, payload: after.payload };
    return Response.json(response);
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    const logger = createApplicationRuntimeLogger({ requestId: authorization.requestId });
    logger.error({ event: "tuition360.t1.mutation_failed", fields: { action, errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "t1_mutation_failed" }, { status: 500 });
  }
}

/**
 * Enrolment creation also scaffolds the enrolment's mid/final review rows
 * (see `scaffoldReviewsForEnrolment` in edu-track-service.ts) — a second
 * resource besides "enrolments" changes, so this can't go through the
 * generic single-resource `mutateResource`. The reviews write is gated on
 * the server's own freshly-read revision rather than a client-supplied one:
 * these are brand-new rows tied to a brand-new enrolment id, so nothing else
 * can be racing to write them, and the client never needed to know the
 * "reviews" resource beforehand for a plain enrolment creation.
 */
async function mutateEnrolmentCreation(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  body: JsonRecord | null,
  input: CreateEnrolmentInput,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const requestedRevision = expectedRevision(body);
  if (requestedRevision === null) return Response.json({ error: "invalid_revision" }, { status: 400 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const before = await repository.readResource("enrolments");
    const beforeReviews = await repository.readResource("reviews");
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(await repository.load()));
    const result = new EduTrackService(localRepository, authorization.staffId).createEnrolment(input);
    const snapshot = localRepository.getSnapshot();
    const after = extractTuition360Resource(snapshot, "enrolments");
    const afterReviews = extractTuition360Resource(snapshot, "reviews");
    const resultId = auditResult(result).id;
    const effectiveTargetId = typeof resultId === "string" ? resultId : "new";
    const audit = mutationEvent("ENROLMENT_CREATED", "enrolment", effectiveTargetId, entitySummary("enrolments", before.payload, "enrolment", effectiveTargetId), entitySummary("enrolments", after.payload, "enrolment", effectiveTargetId));
    const revisions = await repository.replaceResources(
      [
        { envelope: after, expectedRevision: requestedRevision },
        { envelope: afterReviews, expectedRevision: beforeReviews.revision },
      ],
      [applicationAuditStatement(environment, authorization, audit)],
    );
    if (revisions === null) return conflict((await repository.readResource("enrolments")).revision);
    const response: Tuition360ResourceResponse = { resource: "enrolments", revision: revisions.get("enrolments") ?? 0, payload: after.payload };
    return Response.json(response);
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    const logger = createApplicationRuntimeLogger({ requestId: authorization.requestId });
    logger.error({ event: "tuition360.t1.mutation_failed", fields: { action: "ENROLMENT_CREATED", errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "t1_mutation_failed" }, { status: 500 });
  }
}

function auditResult(value: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) return {};
  const id = stringValue(value.id);
  const status = stringValue(value.status);
  return { ...(id === null ? {} : { id }), ...(status === null ? {} : { status }) };
}

function isStudentStatus(value: string): value is StudentStatus {
  return value === "active" || value === "awaiting_action" || value === "completed";
}

function isEnrolmentStatus(value: string): value is EnrolmentStatus {
  return value === "recommended" || value === "parent_accepted" || value === "enrolled" || value === "in_progress" || value === "completed" || value === "cancelled";
}

async function readResource(request: Request, environment: Tuition360AuthEnvironment, resource: Tuition360Resource, authorizationOptions: T1AuthorizationOptions): Promise<Response> {
  const permission = resource === "students" ? "students.read" : "enrolments.read";
  const authorization = await authorizeTuition360Request(request, environment, permission, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  try {
    return Response.json(await new D1EduTrackRepository(environment.DB, authorization.scope).readResource(resource));
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t1.read_failed", fields: { resource, errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "t1_read_failed" }, { status: 500 });
  }
}

async function readStudent(request: Request, environment: Tuition360AuthEnvironment, studentId: string, authorizationOptions: T1AuthorizationOptions): Promise<Response> {
  const authorization = await authorizeTuition360Request(request, environment, "students.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  try {
    const database = await new D1EduTrackRepository(environment.DB, authorization.scope).loadForResources(["students", "enrolments"]);
    const student = database.students.find((item) => item.id === studentId);
    if (!student) return Response.json({ error: "student_not_found" }, { status: 404 });
    const guardianIds = new Set(database.studentGuardians.filter((link) => link.studentId === studentId).map((link) => link.guardianId));
    const guardians = database.guardians.filter((guardian) => guardianIds.has(guardian.id));
    return Response.json({ student, guardians, enrolments: database.enrolments.filter((item) => item.studentId === studentId) });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t1.student_read_failed", fields: { resource: "students", errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "t1_read_failed" }, { status: 500 });
  }
}

async function readGuardians(request: Request, environment: Tuition360AuthEnvironment, studentId: string, guardianId: string | null, authorizationOptions: T1AuthorizationOptions): Promise<Response> {
  const authorization = await authorizeTuition360Request(request, environment, "students.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  try {
    const database = await new D1EduTrackRepository(environment.DB, authorization.scope).loadForResources(["students"]);
    if (!database.students.some((student) => student.id === studentId)) return Response.json({ error: "student_not_found" }, { status: 404 });
    const guardianIds = new Set(database.studentGuardians.filter((link) => link.studentId === studentId).map((link) => link.guardianId));
    const guardians = database.guardians.filter((guardian) => guardianIds.has(guardian.id));
    if (guardianId && !guardians.some((guardian) => guardian.id === guardianId)) return Response.json({ error: "guardian_not_found" }, { status: 404 });
    return Response.json({ studentId, guardians: guardianId ? guardians.filter((guardian) => guardian.id === guardianId) : guardians });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t1.guardians_read_failed", fields: { resource: "students", errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "t1_read_failed" }, { status: 500 });
  }
}

async function readEnrolment(request: Request, environment: Tuition360AuthEnvironment, enrolmentId: string, authorizationOptions: T1AuthorizationOptions): Promise<Response> {
  const authorization = await authorizeTuition360Request(request, environment, "enrolments.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  try {
    const database = await new D1EduTrackRepository(environment.DB, authorization.scope).loadForResources(["enrolments"]);
    const enrolment = database.enrolments.find((item) => item.id === enrolmentId);
    return enrolment ? Response.json({ enrolment }) : Response.json({ error: "enrolment_not_found" }, { status: 404 });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({ event: "tuition360.t1.enrolment_read_failed", fields: { resource: "enrolments", errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "t1_read_failed" }, { status: 500 });
  }
}

async function handleStudentRequest(request: Request, environment: Tuition360AuthEnvironment, segments: readonly string[], authorizationOptions: T1AuthorizationOptions): Promise<Response> {
  const isGuardianPath = segments[1] === "guardians";
  if (segments.length > 2 && !isGuardianPath) return Response.json({ error: "not_found" }, { status: 404 });
  if (isGuardianPath && segments.length > 3) return Response.json({ error: "not_found" }, { status: 404 });
  const studentId = segments[0] ?? null;
  const guardianId = isGuardianPath ? segments[2] ?? null : null;
  if (request.method === "GET") {
    if (studentId && isGuardianPath) return readGuardians(request, environment, studentId, guardianId, authorizationOptions);
    return studentId ? readStudent(request, environment, studentId, authorizationOptions) : readResource(request, environment, "students", authorizationOptions);
  }
  const authorization = await authorizeTuition360Request(request, environment, "students.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!studentId && request.method === "POST") {
    const input = createStudentInput(commandValue(body, "student"));
    return input ? mutateResource(request, environment, authorization, "students", "STUDENT_CREATED", "student", "new", body, (service) => service.createStudent(input)) : Response.json({ error: "invalid_student_request" }, { status: 400 });
  }
  if (studentId && !guardianId && request.method === "PATCH") {
    const input = updateStudentInput(commandValue(body, "student"));
    if (!input) return Response.json({ error: "invalid_student_request" }, { status: 400 });
    if (input.assignedTeacherId !== undefined && !authorization.actor.permissions.includes("administration.manage")) {
      return Response.json({ error: "permission_denied" }, { status: 403 });
    }
    return mutateResource(request, environment, authorization, "students", "STUDENT_UPDATED", "student", studentId, body, (service) => service.updateStudent(studentId, input));
  }
  if (studentId && !guardianId && request.method === "POST") {
    const input = createGuardianInput(commandValue(body, "guardian"));
    return input ? mutateResource(request, environment, authorization, "students", "GUARDIAN_ADDED", "guardian", "new", body, (service) => service.addGuardian(studentId, input)) : Response.json({ error: "invalid_guardian_request" }, { status: 400 });
  }
  if (studentId && guardianId && request.method === "PATCH") {
    const input = updateGuardianInput(commandValue(body, "guardian"));
    return input ? mutateResource(request, environment, authorization, "students", "GUARDIAN_UPDATED", "guardian", guardianId, body, (service) => service.updateGuardian(studentId, guardianId, input)) : Response.json({ error: "invalid_guardian_request" }, { status: 400 });
  }
  if (studentId && guardianId && request.method === "POST") {
    const primary = body?.isPrimary;
    return typeof primary === "boolean"
      ? mutateResource(request, environment, authorization, "students", "STUDENT_GUARDIAN_LINKED", "guardian", guardianId, body, (service) => service.linkExistingGuardian(studentId, guardianId, primary))
      : Response.json({ error: "invalid_guardian_request" }, { status: 400 });
  }
  if (studentId && guardianId && request.method === "DELETE") {
    return mutateResource(request, environment, authorization, "students", "STUDENT_GUARDIAN_UNLINKED", "guardian", guardianId, body, (service) => service.unlinkGuardian(studentId, guardianId));
  }
  return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH, DELETE" } });
}

async function handleEnrolmentRequest(request: Request, environment: Tuition360AuthEnvironment, segments: readonly string[], authorizationOptions: T1AuthorizationOptions): Promise<Response> {
  const enrolmentId = segments[0] ?? null;
  if (request.method === "GET") return enrolmentId ? readEnrolment(request, environment, enrolmentId, authorizationOptions) : readResource(request, environment, "enrolments", authorizationOptions);
  const authorization = await authorizeTuition360Request(request, environment, "enrolments.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!enrolmentId && request.method === "POST") {
    const input = createEnrolmentInput(commandValue(body, "enrolment"));
    return input ? mutateEnrolmentCreation(environment, authorization, body, input) : Response.json({ error: "invalid_enrolment_request" }, { status: 400 });
  }
  if (enrolmentId && request.method === "PATCH") {
    const input = updateEnrolmentInput(commandValue(body, "enrolment"));
    return input ? mutateResource(request, environment, authorization, "enrolments", "ENROLMENT_UPDATED", "enrolment", enrolmentId, body, (service) => service.updateEnrolment(enrolmentId, input)) : Response.json({ error: "invalid_enrolment_request" }, { status: 400 });
  }
  return new Response(null, { status: 405, headers: { Allow: "GET, POST, PATCH" } });
}

export async function handleT1Request(
  request: Request,
  environment: Tuition360AuthEnvironment,
  authorizationOptions: T1AuthorizationOptions = {},
): Promise<Response | null> {
  const pathname = new URL(request.url).pathname;
  const prefix = pathname === "/api/students" || pathname.startsWith("/api/students/")
    ? "students"
    : pathname === "/api/enrolments" || pathname.startsWith("/api/enrolments/")
      ? "enrolments"
      : null;
  if (!prefix) return null;
  const base = `/api/${prefix}`;
  const suffix = pathname.slice(base.length).split("/").filter(Boolean);
  return prefix === "students"
    ? handleStudentRequest(request, environment, suffix, authorizationOptions)
    : handleEnrolmentRequest(request, environment, suffix, authorizationOptions);
}
