import {
  parseTuition360ResourcePayload,
  TUITION360_RESOURCE_CONFIG,
  type Tuition360Resource,
  type Tuition360ResourceResponse,
} from "../app/data/api-contract";
import { recordApplicationAuditEvent, createApplicationRuntimeLogger, type ApplicationAuditEvent } from "@zeren/reusable-auth/integration";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { InvalidDomainTransitionError } from "./domain-validation";
import { D1EduTrackRepository } from "./repositories/d1-edutrack-repository";

type ResourceRequest = Readonly<{
  readonly expectedRevision: number;
  readonly payload: unknown;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRequest(value: unknown): ResourceRequest | null {
  if (!isRecord(value)) return null;
  const expectedRevision = value.expectedRevision;
  return typeof expectedRevision === "number" && Number.isInteger(expectedRevision) && expectedRevision >= 0
    ? { expectedRevision, payload: value.payload }
    : null;
}

function countRecords(value: unknown): number {
  if (!isRecord(value)) return 0;
  return Object.values(value).reduce<number>((total, collection) => total + (Array.isArray(collection) ? collection.length : 0), 0);
}

function countStatus(value: unknown, status: string): number {
  if (!isRecord(value)) return 0;
  return Object.values(value).reduce<number>((total, collection) => {
    if (!Array.isArray(collection)) return total;
    return total + collection.filter((entity) => isRecord(entity) && entity.status === status).length;
  }, 0);
}

function recordIndex(value: unknown): Map<string, string> {
  if (!isRecord(value)) return new Map();
  return new Map(Object.values(value).flatMap((collection) => {
    if (!Array.isArray(collection)) return [];
    return collection.flatMap((entity) => {
      if (!isRecord(entity) || typeof entity.id !== "string") return [];
      return [[entity.id, JSON.stringify(entity)] as const];
    });
  }));
}

function changedRecordIds(before: unknown, after: unknown): readonly string[] {
  const previous = recordIndex(before);
  const next = recordIndex(after);
  return [...new Set([...previous.keys(), ...next.keys()])].filter((id) => previous.get(id) !== next.get(id)).sort();
}

function auditAction(resource: Tuition360Resource, before: unknown, after: unknown): string | null {
  switch (resource) {
    case "dashboard": return null;
    case "students": return countRecords(after) > countRecords(before) ? "STUDENT_CREATED" : "STUDENT_UPDATED";
    case "curricula": return "CURRICULUM_UPDATED";
    case "enrolments": return countRecords(after) > countRecords(before) ? "ENROLMENT_CREATED" : "ENROLMENT_UPDATED";
    case "screenings": return countStatus(after, "completed") > countStatus(before, "completed") ? "SCREENING_COMPLETED" : "SCREENING_UPDATED";
    case "lessons": return countStatus(after, "completed") > countStatus(before, "completed") ? "LESSON_COMPLETED" : "LESSON_UPDATED";
    case "reviews": return countStatus(after, "completed") > countStatus(before, "completed") ? "REVIEW_COMPLETED" : "REVIEW_UPDATED";
    case "reports": return countStatus(after, "current") > countStatus(before, "current") ? "REPORT_PUBLISHED" : "REPORT_UPDATED";
  }
}

export function buildMutationAuditEvent(resource: Tuition360Resource, before: unknown, after: unknown): ApplicationAuditEvent | null {
  const action = auditAction(resource, before, after);
  if (action === null) return null;
  const changedIds = changedRecordIds(before, after);
  return {
    action,
    category: "APPLICATION",
    outcome: "SUCCESS",
    target: { type: resource, id: changedIds.length === 1 ? changedIds[0] : resource },
    before: { recordCount: countRecords(before) },
    after: { recordCount: countRecords(after) },
    metadata: { changedRecordIds: changedIds, changedRecordCount: changedIds.length },
  };
}

function hasNewCurrentReport(before: unknown, after: unknown): boolean {
  if (!isRecord(before) || !isRecord(after) || !Array.isArray(before.reportVersions) || !Array.isArray(after.reportVersions)) return false;
  const previousIds = new Set(before.reportVersions.flatMap((report) => isRecord(report) && report.status === "current" && typeof report.id === "string" ? [report.id] : []));
  return after.reportVersions.some((report) => isRecord(report) && report.status === "current" && typeof report.id === "string" && !previousIds.has(report.id));
}

function conflict(revision: number): Response {
  return Response.json({ error: "resource_conflict", revision }, { status: 409 });
}

export async function handleResourceRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  resource: Tuition360Resource,
): Promise<Response> {
  const configuration = TUITION360_RESOURCE_CONFIG[resource];
  if (request.method !== "GET" && request.method !== "PUT") {
    return new Response(null, { status: 405, headers: { Allow: configuration.managePermission === null ? "GET" : "GET, PUT" } });
  }
  if (request.method === "PUT" && configuration.managePermission === null) {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }

  const permission = request.method === "GET" ? configuration.readPermission : configuration.managePermission;
  if (permission === null) return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, permission, { mutation: request.method === "PUT" });
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const repository = new D1EduTrackRepository(environment.DB);
  try {
    if (request.method === "GET") return Response.json(await repository.readResource(resource));
    const body: unknown = await request.json();
    const parsed = parseRequest(body);
    const envelope = parsed ? parseTuition360ResourcePayload(resource, parsed.payload) : null;
    if (!parsed || !envelope) return Response.json({ error: "invalid_resource_request" }, { status: 400 });
    const before = await repository.readResource(resource);
    if (resource === "reports" && hasNewCurrentReport(before.payload, envelope.payload)) {
      const publishAuthorization = await authorizeTuition360Request(request, environment, "reports.publish", { mutation: true });
      if (publishAuthorization instanceof Response) return publishAuthorization;
    }
    const revision = await repository.replaceResource(envelope, parsed.expectedRevision);
    if (revision === null) return conflict((await repository.readResource(resource)).revision);
    const auditEvent = buildMutationAuditEvent(resource, before.payload, envelope.payload);
    if (auditEvent !== null) {
      try {
        await recordApplicationAuditEvent(environment.DB, authorization.actor, auditEvent, { requestId: authorization.requestId });
      } catch (error: unknown) {
        const logger = createApplicationRuntimeLogger({ requestId: authorization.requestId });
        logger.error({ event: "tuition360.audit.persistence_failed", fields: { errorName: error instanceof Error ? error.name : "UnknownError", action: auditEvent.action } });
        return Response.json({ error: "audit_persistence_failed" }, { status: 500 });
      }
    }
    const response: Tuition360ResourceResponse = { resource, revision, payload: envelope.payload };
    return Response.json(response);
  } catch (error: unknown) {
    if (error instanceof InvalidDomainTransitionError) {
      return Response.json({ error: "invalid_domain_transition" }, { status: 400 });
    }
    const logger = createApplicationRuntimeLogger({ requestId: authorization.requestId });
    logger.error({ event: "tuition360.resource.failed", fields: { resource, errorName: error instanceof Error ? error.name : "UnknownError" } });
    return Response.json({ error: "resource_request_failed" }, { status: 500 });
  }
}
