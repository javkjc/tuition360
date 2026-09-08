import {
  createApplicationRuntimeLogger,
  type ApplicationAuditEvent,
} from "@zeren/reusable-auth/integration";
import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";
import { authorizeTuition360Request, type Tuition360AuthEnvironment, type Tuition360AuthorizedRequest } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields, type Tuition360D1Statement } from "./repositories/d1-edutrack-repository";
import { applicationAuditStatement } from "./t1-api";
import { EduTrackRepository } from "../app/data/repository";
import { MemoryStorageAdapter } from "../app/data/storage";
import type { Tuition360ResourceEnvelope } from "../app/data/api-contract";
import { DomainError, EduTrackService, type CreateReportShareOptions } from "../app/services/edu-track-service";
import { InvalidDomainTransitionError } from "./domain-validation";
import type { ReportShare } from "../app/lib/domain/types";
import type { EduTrackDatabase } from "../app/data/storage";

type JsonRecord = Record<string, unknown>;
type ShareAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function expectedRevision(body: JsonRecord | null): number | null {
  const value = body?.expectedRevision;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Only the client's own optimistic id is ever accepted here — an id is not a
 * secret. Any `token` field in the request body is deliberately never read:
 * `CreateReportShareOptions` has no token field to receive it, and the token
 * that actually gets hashed and stored is always minted server-side inside
 * `EduTrackService.createReportShare`/`revokeAndReplaceReportShare` via
 * `randomToken()`. A client-supplied token is silently ignored, not rejected
 * with an error — there is simply no code path that would ever consult it.
 */
function shareOptions(body: JsonRecord | null, idKey: "shareId" | "nextShareId"): CreateReportShareOptions {
  const id = stringValue(body?.[idKey]) ?? undefined;
  return id === undefined ? {} : { id };
}

function changedEntities<T extends { readonly id: string }>(before: readonly T[], after: readonly T[]): readonly T[] {
  const previous = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
  return after.filter((item) => previous.get(item.id) !== JSON.stringify(item));
}

function conflict(revision: number): Response {
  return Response.json({ error: "resource_conflict", revision }, { status: 409 });
}

function shareSummary(share: ReportShare | undefined): Readonly<Record<string, unknown>> {
  return share ? { id: share.id, status: share.status, guardianId: share.guardianId } : { exists: false };
}

async function executeShareMutation(
  environment: Tuition360AuthEnvironment,
  authorization: Tuition360AuthorizedRequest,
  body: JsonRecord,
  action: string,
  targetId: string,
  // Returns void, not the mutated ReportShare: the service methods return
  // `ReportShare | Promise<ReportShare | null>` (typed that way so a production *client*
  // call can await the network round trip) but this replay always runs on an in-memory
  // MemoryStorageAdapter, which resolves `repo.mutate()` synchronously — so trying to type
  // the callback's return as `ReportShare` here would be a lie. The mutated entity is read
  // back from the diff instead, exactly like `changedEntities` does for every other resource.
  mutate: (service: EduTrackService, database: EduTrackDatabase) => void,
): Promise<Response> {
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const requestedRevision = expectedRevision(body);
  if (requestedRevision === null) return Response.json({ error: "invalid_share_request" }, { status: 400 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    // A full load (not just the "reports" collections) is required: validating that the
    // selected guardian is actually linked to the report's student needs `guardians` and
    // `studentGuardians`, neither of which "reports" resource scoping loads on its own.
    const database = await repository.load();
    const beforeShare = database.reportShares.find((item) => item.id === targetId);
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(database));
    const service = new EduTrackService(localRepository, authorization.staffId);
    mutate(service, database);
    const afterDatabase = localRepository.getSnapshot();
    const changedShares = changedEntities(database.reportShares, afterDatabase.reportShares);
    const changedActivity = changedEntities(database.activityRecords, afterDatabase.activityRecords);
    // The freshly issued (non-revoked) share is always the one this mutation is "about",
    // whether it's a plain create (one changed share) or a resend (the revoked original
    // plus its replacement).
    const share = changedShares.find((item) => item.status !== "revoked");
    if (!share) throw new DomainError("Share mutation produced no active share");
    // Deliberately not `extractTuition360Resource` here: that helper scrubs every share's
    // token for read exposure, and this envelope is what `replaceResource` persists — the
    // real token has to survive into it, or the newly created share can never be hashed and
    // looked up again by a guardian (see `shareTokenHash`/`insertEntityStatement`).
    const after: Tuition360ResourceEnvelope = {
      resource: "reports",
      payload: {
        reportVersions: afterDatabase.reportVersions,
        reportShares: afterDatabase.reportShares,
        parentDecisions: afterDatabase.parentDecisions,
        activityRecords: afterDatabase.activityRecords,
      },
    };
    const audit: ApplicationAuditEvent = {
      action,
      category: "APPLICATION",
      outcome: "SUCCESS",
      target: { type: "report_share", id: share.id },
      before: shareSummary(beforeShare),
      after: shareSummary(share),
    };
    const auditStatement: Tuition360D1Statement = applicationAuditStatement(environment, authorization, audit);
    const revision = await repository.replaceResource(after, requestedRevision, [auditStatement]);
    if (revision === null) return conflict((await repository.readResource("reports")).revision);
    return Response.json({ resource: "reports", revision, patch: { reportVersions: [], reportShares: changedShares, parentDecisions: [], activityRecords: changedActivity } });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.share.mutation_failed",
      fields: { action, errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "share_mutation_failed" }, { status: 500 });
  }
}

async function handleCreateShare(
  request: Request,
  environment: Tuition360AuthEnvironment,
  reportVersionId: string,
  authorizationOptions: ShareAuthorizationOptions,
): Promise<Response> {
  const authorization = await authorizeTuition360Request(request, environment, "parent_reports.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!body) return Response.json({ error: "invalid_share_request" }, { status: 400 });
  // guardianId is a staff selection, but it is only ever trusted once it's verified — inside
  // the service — to actually be linked to *this* report's student, looked up server-side
  // from reportVersionId. The client never gets to hand us a studentId directly.
  const guardianId = stringValue(body.guardianId);
  if (!guardianId) return Response.json({ error: "invalid_share_request" }, { status: 400 });
  const options = shareOptions(body, "shareId");
  return executeShareMutation(environment, authorization, body, "REPORT_SHARE_CREATED", options.id ?? "new", (service) => {
    service.createReportShare(reportVersionId, guardianId, options);
  });
}

/**
 * Revoke is its own request/response shape, not a variant of
 * `executeShareMutation`: it needs to (a) treat "already revoked" as a
 * successful no-op that skips persistence entirely (idempotence must not
 * bump the resource revision or emit a duplicate audit event on retry), and
 * (b) identify the changed share by id rather than by "not revoked" — the
 * exact opposite of what create/resend are looking for.
 */
async function handleRevokeShare(
  request: Request,
  environment: Tuition360AuthEnvironment,
  reportVersionId: string,
  shareId: string,
  authorizationOptions: ShareAuthorizationOptions,
): Promise<Response> {
  const authorization = await authorizeTuition360Request(request, environment, "parent_reports.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null)) ?? {};
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const requestedRevision = expectedRevision(body);
  if (requestedRevision === null) return Response.json({ error: "invalid_share_request" }, { status: 400 });
  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    const database = await repository.load();
    const beforeShare = database.reportShares.find((item) => item.id === shareId);
    if (!beforeShare || beforeShare.reportVersionId !== reportVersionId) {
      return Response.json({ error: "validation_failed", message: `Unknown report share: ${shareId}` }, { status: 400 });
    }
    if (beforeShare.status === "revoked") {
      const current = await repository.readResource("reports");
      return Response.json({ resource: "reports", revision: current.revision, patch: { reportVersions: [], reportShares: [], parentDecisions: [], activityRecords: [] } });
    }
    const localRepository = new EduTrackRepository(new MemoryStorageAdapter(database));
    const service = new EduTrackService(localRepository, authorization.staffId);
    service.revokeReportShare(shareId);
    const afterDatabase = localRepository.getSnapshot();
    const changedShares = changedEntities(database.reportShares, afterDatabase.reportShares);
    const changedActivity = changedEntities(database.activityRecords, afterDatabase.activityRecords);
    const share = changedShares.find((item) => item.id === shareId);
    if (!share) throw new DomainError("Revoke mutation produced no change");
    const after: Tuition360ResourceEnvelope = {
      resource: "reports",
      payload: {
        reportVersions: afterDatabase.reportVersions,
        reportShares: afterDatabase.reportShares,
        parentDecisions: afterDatabase.parentDecisions,
        activityRecords: afterDatabase.activityRecords,
      },
    };
    const audit: ApplicationAuditEvent = {
      action: "REPORT_SHARE_REVOKED",
      category: "APPLICATION",
      outcome: "SUCCESS",
      target: { type: "report_share", id: share.id },
      before: shareSummary(beforeShare),
      after: shareSummary(share),
    };
    const auditStatement: Tuition360D1Statement = applicationAuditStatement(environment, authorization, audit);
    const revision = await repository.replaceResource(after, requestedRevision, [auditStatement]);
    if (revision === null) return conflict((await repository.readResource("reports")).revision);
    return Response.json({ resource: "reports", revision, patch: { reportVersions: [], reportShares: changedShares, parentDecisions: [], activityRecords: changedActivity } });
  } catch (error: unknown) {
    if (error instanceof DomainError || error instanceof InvalidDomainTransitionError) return Response.json({ error: "validation_failed", message: error.message }, { status: 400 });
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.share.mutation_failed",
      fields: { action: "REPORT_SHARE_REVOKED", errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "share_mutation_failed" }, { status: 500 });
  }
}

async function handleResendShare(
  request: Request,
  environment: Tuition360AuthEnvironment,
  reportVersionId: string,
  shareId: string,
  authorizationOptions: ShareAuthorizationOptions,
): Promise<Response> {
  const authorization = await authorizeTuition360Request(request, environment, "parent_reports.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  const body = requestRecord(await request.json().catch(() => null));
  if (!body) return Response.json({ error: "invalid_share_request" }, { status: 400 });
  const options = shareOptions(body, "nextShareId");
  return executeShareMutation(environment, authorization, body, "REPORT_SHARE_RESENT", shareId, (service, database) => {
    const existing = database.reportShares.find((item) => item.id === shareId);
    if (!existing || existing.reportVersionId !== reportVersionId) throw new DomainError(`Unknown report share: ${shareId}`);
    service.revokeAndReplaceReportShare(shareId, options);
  });
}

export async function handleShareRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  segments: readonly string[],
  authorizationOptions: ShareAuthorizationOptions = {},
): Promise<Response | null> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const reportVersionId = segments[0] ?? null;
  if (!reportVersionId) return null;
  if (segments.length === 2 && segments[1] === "share") {
    return handleCreateShare(request, environment, reportVersionId, authorizationOptions);
  }
  if (segments.length === 4 && segments[1] === "shares" && segments[3] === "resend") {
    const shareId = segments[2];
    if (!shareId) return null;
    return handleResendShare(request, environment, reportVersionId, shareId, authorizationOptions);
  }
  if (segments.length === 4 && segments[1] === "shares" && segments[3] === "revoke") {
    const shareId = segments[2];
    if (!shareId) return null;
    return handleRevokeShare(request, environment, reportVersionId, shareId, authorizationOptions);
  }
  return null;
}
