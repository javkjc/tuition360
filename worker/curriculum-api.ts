import {
  createApplicationRuntimeLogger,
  type ApplicationAuditEvent,
} from "@zeren/reusable-auth/integration";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";
import { extractTuition360Resource, type Tuition360ResourceResponse } from "../app/data/api-contract";
import { authorizeTuition360Request, type Tuition360AuthEnvironment, type Tuition360AuthorizedRequest } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields, type Tuition360D1Statement } from "./repositories/d1-edutrack-repository";
import { applicationAuditStatement } from "./t1-api";
import { EduTrackRepository } from "../app/data/repository";
import { MemoryStorageAdapter } from "../app/data/storage";
import {
  DomainError,
  EduTrackService,
  type CreateCurriculumInput,
  type CreateLessonTemplateInput,
  type UpdateCurriculumVersionInput,
  type UpdateLessonTemplateInput,
} from "../app/services/edu-track-service";
import { InvalidDomainTransitionError } from "./domain-validation";
import type { EduTrackDatabase } from "../app/data/storage";
import type { PlacementTier } from "../app/lib/domain/types";

type JsonRecord = Record<string, unknown>;
type CurriculumAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringArray(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
}

function expectedRevision(body: JsonRecord | null): number | null {
  const value = body?.expectedRevision;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function isPlacementTier(value: unknown): value is PlacementTier {
  return value === "tier_a" || value === "tier_b" || value === "tier_c";
}

function conflict(revision: number): Response {
  return Response.json({ error: "resource_conflict", revision }, { status: 409 });
}

function createCurriculumInput(body: JsonRecord | null): CreateCurriculumInput | null {
  const name = stringValue(body?.name);
  const code = stringValue(body?.code);
  const description = stringValue(body?.description);
  const targetTier = body?.targetTier;
  const relatedAssessmentDefinitionId = stringValue(body?.relatedAssessmentDefinitionId);
  const midReviewLessonNumber = numberValue(body?.midReviewLessonNumber);
  const expectedDurationWeeks = numberValue(body?.expectedDurationWeeks);
  const finalReviewRequirements = stringValue(body?.finalReviewRequirements);
  if (name === null || code === null || description === null || !isPlacementTier(targetTier) || relatedAssessmentDefinitionId === null
    || midReviewLessonNumber === null || expectedDurationWeeks === null || finalReviewRequirements === null) {
    return null;
  }
  return { name, code, description, targetTier, relatedAssessmentDefinitionId, midReviewLessonNumber, expectedDurationWeeks, finalReviewRequirements };
}

function updateCurriculumVersionInput(body: JsonRecord | null): UpdateCurriculumVersionInput | null {
  if (!body) return null;
  const input: UpdateCurriculumVersionInput = {};
  if (body.midReviewLessonNumber !== undefined) {
    const value = numberValue(body.midReviewLessonNumber);
    if (value === null) return null;
    input.midReviewLessonNumber = value;
  }
  if (body.expectedDurationWeeks !== undefined) {
    const value = numberValue(body.expectedDurationWeeks);
    if (value === null) return null;
    input.expectedDurationWeeks = value;
  }
  if (body.finalReviewRequirements !== undefined) {
    const value = stringValue(body.finalReviewRequirements);
    if (value === null) return null;
    input.finalReviewRequirements = value;
  }
  return input;
}

function lessonTemplateInput(body: JsonRecord | null): CreateLessonTemplateInput | null {
  const title = stringValue(body?.title);
  const overview = stringValue(body?.overview);
  const objectives = stringArray(body?.objectives);
  const plannedActivities = stringArray(body?.plannedActivities);
  if (title === null || overview === null || objectives === null || plannedActivities === null) return null;
  return { title, overview, objectives, plannedActivities };
}

function updateLessonTemplateInput(body: JsonRecord | null): UpdateLessonTemplateInput | null {
  if (!body) return null;
  const input: UpdateLessonTemplateInput = {};
  if (body.title !== undefined) {
    const value = stringValue(body.title);
    if (value === null) return null;
    input.title = value;
  }
  if (body.overview !== undefined) {
    const value = stringValue(body.overview);
    if (value === null) return null;
    input.overview = value;
  }
  if (body.objectives !== undefined) {
    const value = stringArray(body.objectives);
    if (value === null) return null;
    input.objectives = value;
  }
  if (body.plannedActivities !== undefined) {
    const value = stringArray(body.plannedActivities);
    if (value === null) return null;
    input.plannedActivities = value;
  }
  return input;
}

async function executeCurriculumMutation(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  body: JsonRecord,
  action: string,
  target: Readonly<{ readonly type: string; readonly id: string }>,
  mutate: (service: EduTrackService, database: EduTrackDatabase) => void,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const requestedRevision = expectedRevision(body);
  if (requestedRevision === null) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const database = await repository.load();
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(database));
    const service = new EduTrackService(localRepository, authorization.staffId);
    mutate(service, database);
    const afterDatabase = localRepository.getSnapshot();
    const envelope = extractTuition360Resource(afterDatabase, "curricula");
    const audit: ApplicationAuditEvent = {
      action,
      category: "APPLICATION",
      outcome: "SUCCESS",
      target,
    };
    const auditStatement: Tuition360D1Statement = applicationAuditStatement(environment, authorization, audit);
    const revision = await repository.replaceResource(envelope, requestedRevision, [auditStatement]);
    if (revision === null) return conflict((await repository.readResource("curricula")).revision);
    const response: Tuition360ResourceResponse = { resource: "curricula", revision, payload: envelope.payload };
    return Response.json(response);
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.curriculum.mutation_failed",
      fields: { action, errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "curriculum_mutation_failed" }, { status: 500 });
  }
}

async function authorizeManage(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: CurriculumAuthorizationOptions): Promise<Tuition360AuthorizedRequest | Response> {
  return authorizeTuition360Request(request, environment, "curricula.manage", { ...authorizationOptions, mutation: true });
}

async function handleCreateCurriculum(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  const input = body ? createCurriculumInput(body) : null;
  if (!body || !input) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_DRAFT_CREATED", { type: "curriculum_definition", id: "new" }, (service) => {
    service.createCurriculum(input);
  });
}

async function handleAmendCurriculum(request: Request, environment: Tuition360AuthEnvironment, definitionId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!body) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_AMENDED", { type: "curriculum_definition", id: definitionId }, (service) => {
    service.amendCurriculum(definitionId);
  });
}

async function handleUpdateCurriculumVersion(request: Request, environment: Tuition360AuthEnvironment, versionId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  const input = body ? updateCurriculumVersionInput(body) : null;
  if (!body || !input) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_DRAFT_UPDATED", { type: "curriculum_version", id: versionId }, (service) => {
    service.updateCurriculumVersion(versionId, input);
  });
}

async function handleDiscardCurriculumDraft(request: Request, environment: Tuition360AuthEnvironment, versionId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!body) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_DRAFT_DISCARDED", { type: "curriculum_version", id: versionId }, (service) => {
    service.discardCurriculumDraft(versionId);
  });
}

async function handlePublishCurriculumVersion(request: Request, environment: Tuition360AuthEnvironment, versionId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!body) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_PUBLISHED", { type: "curriculum_version", id: versionId }, (service) => {
    service.publishCurriculumVersion(versionId);
  });
}

async function handleArchiveCurriculumVersion(request: Request, environment: Tuition360AuthEnvironment, versionId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!body) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  const force = body.force === true;
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_ARCHIVED", { type: "curriculum_version", id: versionId }, (service) => {
    service.archiveCurriculumVersion(versionId, { force });
  });
}

async function handleAddLessonTemplate(request: Request, environment: Tuition360AuthEnvironment, versionId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  const input = body ? lessonTemplateInput(body) : null;
  if (!body || !input) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_LESSON_TEMPLATE_ADDED", { type: "curriculum_version", id: versionId }, (service) => {
    service.addLessonTemplate(versionId, input);
  });
}

async function handleReorderLessonTemplates(request: Request, environment: Tuition360AuthEnvironment, versionId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  const orderedTemplateIds = body ? stringArray(body.orderedTemplateIds) : null;
  if (!body || !orderedTemplateIds) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_LESSON_SEQUENCE_REORDERED", { type: "curriculum_version", id: versionId }, (service) => {
    service.reorderLessonTemplates(versionId, orderedTemplateIds);
  });
}

async function handleUpdateLessonTemplate(request: Request, environment: Tuition360AuthEnvironment, templateId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  const input = body ? updateLessonTemplateInput(body) : null;
  if (!body || !input) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_LESSON_TEMPLATE_UPDATED", { type: "lesson_template", id: templateId }, (service) => {
    service.updateLessonTemplate(templateId, input);
  });
}

async function handleRemoveLessonTemplate(request: Request, environment: Tuition360AuthEnvironment, templateId: string, authorizationOptions: CurriculumAuthorizationOptions): Promise<Response> {
  const authorization = await authorizeManage(request, environment, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!body) return Response.json({ error: "invalid_curriculum_request" }, { status: 400 });
  return executeCurriculumMutation(environment, authorization, body, "CURRICULUM_LESSON_TEMPLATE_REMOVED", { type: "lesson_template", id: templateId }, (service) => {
    service.removeLessonTemplate(templateId);
  });
}

export async function handleCurriculumRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  segments: readonly string[],
  authorizationOptions: CurriculumAuthorizationOptions = {},
): Promise<Response | null> {
  if (segments.length === 0) {
    if (request.method !== "POST") return null; // GET falls through to the generic bulk resource read
    return handleCreateCurriculum(request, environment, authorizationOptions);
  }
  if (segments.length === 2 && segments[0] === "lessons") {
    const templateId = segments[1];
    if (request.method === "PATCH") return handleUpdateLessonTemplate(request, environment, templateId, authorizationOptions);
    if (request.method === "DELETE") return handleRemoveLessonTemplate(request, environment, templateId, authorizationOptions);
    return new Response(null, { status: 405, headers: { Allow: "PATCH, DELETE" } });
  }
  const id = segments[0];
  if (segments.length === 1 && request.method === "PATCH") return handleUpdateCurriculumVersion(request, environment, id, authorizationOptions);
  if (segments.length === 1 && request.method === "DELETE") return handleDiscardCurriculumDraft(request, environment, id, authorizationOptions);
  if (segments.length === 2 && segments[1] === "amend") {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return handleAmendCurriculum(request, environment, id, authorizationOptions);
  }
  if (segments.length === 2 && segments[1] === "publish") {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return handlePublishCurriculumVersion(request, environment, id, authorizationOptions);
  }
  if (segments.length === 2 && segments[1] === "archive") {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return handleArchiveCurriculumVersion(request, environment, id, authorizationOptions);
  }
  if (segments.length === 2 && segments[1] === "lessons") {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return handleAddLessonTemplate(request, environment, id, authorizationOptions);
  }
  if (segments.length === 3 && segments[1] === "lessons" && segments[2] === "reorder") {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return handleReorderLessonTemplates(request, environment, id, authorizationOptions);
  }
  return null;
}
