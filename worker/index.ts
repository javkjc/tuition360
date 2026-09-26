import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { createRuntimeLogger } from "@zeren/reusable-auth/logging";
import {
  AccessIdentityProviderError,
  AccessIdentityRequiredError,
  AuthenticatedUserNotFoundError,
  errorName,
  InactiveUserError,
} from "@zeren/reusable-auth/auth";
import {
  createAccessIdentityConfiguration,
  requireActiveUser,
  syncPermissionRegistry,
} from "@zeren/reusable-auth/auth";
import { CloudflareAccessProvisioner } from "@zeren/reusable-auth/access";
import { handleAdminRequest } from "@zeren/reusable-auth/admin";
import { recordApplicationAuditEvent } from "@zeren/reusable-auth/integration";
import { withSecurityHeaders } from "@zeren/reusable-auth/security/headers";
import { CrossOriginRequestError, assertSameOriginMutation } from "@zeren/reusable-auth/security/request-security";
import { loadIntegrationConfig } from "@zeren/reusable-auth/integration";
import { handleStateRequest } from "./state-api";
import { handleResourceRequest } from "./resource-api";
import { handleT1Request } from "./t1-api";
import { handleT2Request } from "./t2-api";
import { handleLessonRequest } from "./lesson-api";
import { handleTakeHomeNoteRequest } from "./take-home-note-api";
import { handleSessionPermissions } from "./session-api";
import { handleParentReport } from "./parent-report";
import { handleProgressRequest, type ProgressResource } from "./progress-api";
import { handleReviewRequest } from "./review-api";
import { handleShareRequest } from "./share-api";
import { handleCurriculumRequest } from "./curriculum-api";
import { handleNextCurriculumRequest, handleProgressionEnrolmentRequest } from "./next-curriculum-api";
import { authenticationFailure, createTuition360AuthModule } from "./integration/access-control/route-guard";
import { handleStudentExists, handleStudentsList } from "./students-list-api";
import { handleReviewsList } from "./reviews-list-api";
import { handleReportsList } from "./reports-list-api";
import { handleLessonsList } from "./lessons-list-api";
import { handleWorkQueue } from "./work-queue-api";
import { handleInsights } from "./insights-api";
import { handleSearch } from "./search-api";
import { handleStudentImportTemplate, handleStudentsImportCommit, handleStudentsImportPreview } from "./import-export-api";
import { handleCurriculumImportCommit, handleCurriculumImportPreview, handleCurriculumImportTemplate } from "./curriculum-import-api";
import { handleExportRequest, isExportResource } from "./export-api";
import { logApiRequest } from "./request-observability";
import { mintRequestId, requestIdFor, REQUEST_ID_HEADER } from "./request-context";
import { TUITION360_RESOURCES, type Tuition360Resource } from "../app/data/api-contract";
import { TUITION360_ACCESS_CONTROL } from "./integration/access-control/application-manifest";

function resourceFromPath(pathname: string): Tuition360Resource | null {
  const segment = pathname.startsWith("/api/") ? pathname.slice(5) : "";
  return TUITION360_RESOURCES.find((resource) => resource === segment) ?? null;
}

function progressTarget(pathname: string): { readonly resource: ProgressResource; readonly recordId: string } | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length !== 4 || segments[0] !== "api" || segments[3] !== "progress" || !segments[2]) return null;
  if (segments[1] === "students" || segments[1] === "enrolments") {
    return { resource: segments[1] === "students" ? "student" : "enrolment", recordId: segments[2] };
  }
  return null;
}

function imageFormat(value: string): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | "image/avif" | "rgb" | "rgba" {
  switch (value) {
    case "image/jpeg":
    case "image/png":
    case "image/gif":
    case "image/webp":
    case "image/avif":
    case "rgb":
    case "rgba":
      return value;
    default:
      return "image/webp";
  }
}

async function handleAccessControlSync(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (!env.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const requestId = requestIdFor(request);
  try {
    assertSameOriginMutation(request);
    const actor = await requireActiveUser(
      request,
      {},
      env.DB,
      { ...createAccessIdentityConfiguration(env), requestId },
    );
    if (!actor.roles.includes("SUPER_ADMIN")) return Response.json({ error: "permission_denied" }, { status: 403 });
    const result = await syncPermissionRegistry(env.DB, TUITION360_ACCESS_CONTROL);
    await recordApplicationAuditEvent(env.DB, actor, {
      action: "TUITION360_ACCESS_CONTROL_SYNC",
      category: "APPLICATION",
      outcome: "SUCCESS",
      target: { type: "access_control", id: "tuition360" },
      after: result,
    }, { requestId });
    return Response.json(result);
  } catch (error: unknown) {
    if (error instanceof CrossOriginRequestError) return Response.json({ error: "cross_origin_request" }, { status: 403 });
    if (error instanceof AccessIdentityRequiredError || error instanceof AccessIdentityProviderError || error instanceof AuthenticatedUserNotFoundError || error instanceof InactiveUserError) {
      return authenticationFailure(error);
    }
    createRuntimeLogger({ requestId }).error({
      event: "tuition360.access_control_sync.failed",
      fields: { errorName: errorName(error) },
    });
    return Response.json({ error: "access_control_sync_failed" }, { status: 500 });
  }
}

async function handleApi(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const progress = progressTarget(url.pathname);
  if (progress) return handleProgressRequest(request, env, progress.resource, progress.recordId);
  if (url.pathname === "/api/admin/access-control/sync") return handleAccessControlSync(request, env);
  if (url.pathname === "/api/session/permissions") return handleSessionPermissions(request, env);
  if (url.pathname === "/api/admin" || url.pathname.startsWith("/api/admin/")) {
    if (!env.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
    const requestId = requestIdFor(request);
    return handleAdminRequest(request, env.DB, {}, { ...createAccessIdentityConfiguration(env), requestId }, {
      createAccessProvisioner: () => new CloudflareAccessProvisioner(env, fetch, requestId),
      requestId,
    });
  }
  if (url.pathname === "/api/students/list") return handleStudentsList(request, env);
  if (url.pathname === "/api/students/exists") return handleStudentExists(request, env);
  if (url.pathname === "/api/lessons/list") return handleLessonsList(request, env);
  if (url.pathname === "/api/reviews/list") return handleReviewsList(request, env);
  if (url.pathname === "/api/reports/list") return handleReportsList(request, env);
  if (url.pathname === "/api/work-queue") return handleWorkQueue(request, env);
  if (url.pathname === "/api/insights") return handleInsights(request, env);
  if (url.pathname === "/api/search") return handleSearch(request, env);
  if (url.pathname === "/api/import/students/template") return handleStudentImportTemplate(request, env);
  if (url.pathname === "/api/import/students/preview") return handleStudentsImportPreview(request, env);
  if (url.pathname === "/api/import/students/commit") return handleStudentsImportCommit(request, env);
  if (url.pathname === "/api/import/curriculum/template") return handleCurriculumImportTemplate(request, env);
  if (url.pathname === "/api/import/curriculum/preview") return handleCurriculumImportPreview(request, env);
  if (url.pathname === "/api/import/curriculum/commit") return handleCurriculumImportCommit(request, env);
  if (url.pathname.startsWith("/api/export/")) {
    const resource = url.pathname.slice("/api/export/".length);
    if (!isExportResource(resource)) return Response.json({ error: "unknown_export_resource" }, { status: 404 });
    return handleExportRequest(request, env, resource);
  }
  if (url.pathname.startsWith("/api/parent/report/")) return handleParentReport(request, env.DB);
  if (url.pathname === "/api/lessons" || url.pathname.startsWith("/api/lessons/")) {
    const suffix = url.pathname.slice("/api/lessons".length).split("/").filter(Boolean);
    return handleLessonRequest(request, env, suffix);
  }
  if (url.pathname === "/api/take-home-notes" || url.pathname.startsWith("/api/take-home-notes/")) {
    const suffix = url.pathname.slice("/api/take-home-notes".length).split("/").filter(Boolean);
    return handleTakeHomeNoteRequest(request, env, suffix);
  }
  if (url.pathname === "/api/reviews" || url.pathname.startsWith("/api/reviews/")) {
    const suffix = url.pathname.slice("/api/reviews".length).split("/").filter(Boolean);
    return handleReviewRequest(request, env, suffix);
  }
  if (url.pathname.startsWith("/api/enrolments/") && url.pathname.endsWith("/next")) {
    const suffix = url.pathname.slice("/api/enrolments/".length).split("/").filter(Boolean);
    return handleNextCurriculumRequest(request, env, suffix);
  }
  if (url.pathname.startsWith("/api/enrolments/") && url.pathname.endsWith("/progression")) {
    const suffix = url.pathname.slice("/api/enrolments/".length).split("/").filter(Boolean);
    return handleProgressionEnrolmentRequest(request, env, suffix);
  }
  if (url.pathname.startsWith("/api/reports/")) {
    const suffix = url.pathname.slice("/api/reports/".length).split("/").filter(Boolean);
    const shareResponse = await handleShareRequest(request, env, suffix);
    if (shareResponse) return shareResponse;
  }
  if (url.pathname === "/api/curricula" || url.pathname.startsWith("/api/curricula/")) {
    const suffix = url.pathname.slice("/api/curricula".length).split("/").filter(Boolean);
    const curriculumResponse = await handleCurriculumRequest(request, env, suffix);
    if (curriculumResponse) return curriculumResponse;
  }
  const t2Response = await handleT2Request(request, env);
  if (t2Response) return t2Response;
  const t1Response = await handleT1Request(request, env);
  if (t1Response) return t1Response;
  if (url.pathname === "/api/state") {
    const response = await handleStateRequest(request, env.DB, createTuition360AuthModule(env));
    const headers = new Headers(response.headers);
    headers.set("Deprecation", "true");
    headers.set("Sunset", "resource-api-migration");
    return new Response(response.body, { status: response.status, headers });
  }
  const resource = resourceFromPath(url.pathname);
  return resource === null ? null : handleResourceRequest(request, env, resource);
}

/**
 * One correlation ID per incoming request, generated here and nowhere else.
 * It's attached to the request itself (as X-Request-Id) so every downstream
 * layer that wants it — authorizeTuition360Request's logging/audit context,
 * in particular — reads the same value instead of minting its own, and it's
 * attached to every outgoing response (success, 4xx, or the 500 below) so
 * it's visible to whoever is debugging a specific failed request, not just
 * to server-side logs.
 */
function finishResponse(response: Response, request: Request, requestId: string): Response {
  const withHeaders = withSecurityHeaders(response, request);
  const headers = new Headers(withHeaders.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  return new Response(withHeaders.body, { status: withHeaders.status, statusText: withHeaders.statusText, headers });
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestId = mintRequestId();
    const headers = new Headers(request.headers);
    headers.set(REQUEST_ID_HEADER, requestId);
    const correlatedRequest = new Request(request, { headers });
    const startedAt = performance.now();
    try {
      if (env.TUITION360_MODE === "production") loadIntegrationConfig(env);
      const apiResponse = await handleApi(correlatedRequest, env);
      if (apiResponse) {
        logApiRequest(request, apiResponse, requestId, performance.now() - startedAt);
        return finishResponse(apiResponse, request, requestId);
      }

      if (new URL(request.url).pathname === "/_vinext/image") {
        const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
        const response = await handleImageOptimization(correlatedRequest, {
          fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
          transformImage: async (body, { width, format, quality }) => {
            const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format: imageFormat(format), quality });
            return result.response();
          },
        }, allowedWidths);
        return finishResponse(response, request, requestId);
      }

      return finishResponse(await handler.fetch(correlatedRequest, env, ctx), request, requestId);
    } catch (error: unknown) {
      createRuntimeLogger({ requestId }).error({
        event: "tuition360.worker.failed",
        fields: { errorName: errorName(error) },
      });
      return finishResponse(Response.json({ error: "internal_error" }, { status: 500 }), request, requestId);
    }
  },
} satisfies ExportedHandler<Env>;

export { worker };
export default worker;
