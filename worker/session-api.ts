import { AccessIdentityProviderError, AccessIdentityRequiredError, AuthenticatedUserNotFoundError, InactiveUserError, createAccessIdentityConfiguration, requireActiveUser } from "@zeren/reusable-auth/auth";
import { createRuntimeLogger } from "@zeren/reusable-auth/logging";
import { authenticationFailure, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";

export async function handleSessionPermissions(request: Request, environment: Tuition360AuthEnvironment): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  const requestId = request.headers.get("X-Request-Id") || crypto.randomUUID();
  try {
    const actor = await requireActiveUser(request, {}, environment.DB, { ...createAccessIdentityConfiguration(environment), requestId });
    return Response.json({ permissions: actor.permissions }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    if (error instanceof AccessIdentityRequiredError || error instanceof AccessIdentityProviderError || error instanceof AuthenticatedUserNotFoundError || error instanceof InactiveUserError) return authenticationFailure(error);
    createRuntimeLogger({ requestId }).error({ event: "tuition360.session.permissions_failed", fields: { errorName: error instanceof Error ? error.name : "UnknownError" } });
    return Response.json({ error: "session_permissions_failed" }, { status: 500 });
  }
}
