import {
  AccessIdentityProviderError,
  AccessIdentityRequiredError,
  AuthenticatedUserNotFoundError,
  createAccessIdentityConfiguration,
  errorName,
  hasErrorMessage,
  hasErrorName,
  InactiveUserError,
  PermissionDeniedError,
  requireActiveUser,
  requirePermission,
} from "@zeren/reusable-auth/auth";
import type {
  AccessContextLike,
  AccessIdentityConfiguration,
  AccessIdentityEnvironment,
  AuthenticatedAppUser,
} from "@zeren/reusable-auth/auth";
import { createRequestId } from "@zeren/reusable-auth/logging";
import { createRuntimeLogger } from "@zeren/reusable-auth/logging";
import { assertSameOriginMutation, CrossOriginRequestError } from "@zeren/reusable-auth/security/request-security";
import { resolveStaffId, StaffIdentityNotLinkedError } from "./staff-identity";
import { resolveAccessScope, type Tuition360AccessScope } from "./access-scope";

export const TUITION360_STATE_PERMISSION = "administration.manage" as const;

export interface Tuition360AuthModuleAdapter {
  authorize(request: Request, permission: string): Promise<Response | null>;
}

export type Tuition360AuthorizedRequest = Readonly<{
  readonly actor: AuthenticatedAppUser;
  readonly requestId: string;
  /** The Tuition360 `tuition360_staff_users.id` linked to `actor.id`. Never the raw identity-provider ID. */
  readonly staffId: string;
  /** Which rows this caller may see/write at the repository layer. */
  readonly scope: Tuition360AccessScope;
}>;

export type Tuition360AuthEnvironment = AccessIdentityEnvironment & {
  readonly DB?: D1Database;
};

export function authenticationFailure(error: unknown): Response {
  if (
    error instanceof AuthenticatedUserNotFoundError
    || error instanceof InactiveUserError
    || hasErrorName(error, "AuthenticatedUserNotFoundError")
    || hasErrorName(error, "InactiveUserError")
    || hasErrorMessage(error, "The authenticated user is not provisioned")
    || hasErrorMessage(error, "The authenticated user is not active")
  ) {
    return Response.json({ error: "authorization_denied" }, { status: 403 });
  }

  if (
    error instanceof AccessIdentityRequiredError
    || error instanceof AccessIdentityProviderError
    || hasErrorName(error, "AccessIdentityRequiredError")
    || hasErrorName(error, "AccessIdentityProviderError")
    || hasErrorMessage(error, "A Cloudflare Access identity is required")
    || hasErrorMessage(error, "Cloudflare Access identity could not be retrieved")
  ) {
    return Response.json({ error: "authentication_required" }, { status: 401 });
  }

  if (error instanceof PermissionDeniedError || hasErrorName(error, "PermissionDeniedError")) {
    return Response.json({ error: "permission_denied" }, { status: 403 });
  }

  return Response.json({ error: "authentication_required" }, { status: 401 });
}

export async function authorizeTuition360Request(
  request: Request,
  environment: Tuition360AuthEnvironment,
  permission: string,
  options: Readonly<{
    readonly mutation?: boolean;
    readonly keySet?: AccessIdentityConfiguration["keySet"];
    readonly now?: () => Date;
  }> = {},
): Promise<Tuition360AuthorizedRequest | Response> {
  // Reuses the correlation ID the outer worker.fetch() wrapper generated
  // once per incoming request (set as the X-Request-Id header before
  // dispatch — see worker/index.ts) so every log line, audit event, and
  // error response for one HTTP request shares one ID end to end, instead
  // of each route handler minting its own. Falls back to a fresh id for
  // direct/test invocations that call this function without going through
  // that wrapper (every existing test does this, unaffected).
  const requestId = request.headers.get("X-Request-Id") || createRequestId();
  if (!environment.DB) {
    return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  }

  try {
    if (options.mutation === true) assertSameOriginMutation(request);
    const configuration = {
      ...createAccessIdentityConfiguration(environment),
      requestId,
      ...(options.keySet === undefined ? {} : { keySet: options.keySet }),
      ...(options.now === undefined ? {} : { now: options.now }),
    };
    const actor = await requireActiveUser(request, {} satisfies AccessContextLike, environment.DB, configuration);
    await requirePermission(environment.DB, actor.id, permission);
    const staffId = await resolveStaffId(environment.DB, actor.id);
    const scope = resolveAccessScope(actor, staffId);
    return { actor, requestId, staffId, scope } satisfies Tuition360AuthorizedRequest;
  } catch (error: unknown) {
    if (error instanceof CrossOriginRequestError) return Response.json({ error: "cross_origin_request" }, { status: 403 });
    if (error instanceof StaffIdentityNotLinkedError) {
      createRuntimeLogger({ requestId }).warn({
        event: "tuition360.authorization.staff_identity_not_linked",
        fields: { permission },
      });
      return Response.json(
        { error: "staff_identity_not_linked", message: "This account is not linked to a Tuition360 staff record." },
        { status: 403 },
      );
    }
    createRuntimeLogger({ requestId }).warn({
      event: "tuition360.authorization.failed",
      fields: { errorName: errorName(error), permission },
    });
    return authenticationFailure(error);
  }
}

export function createTuition360AuthModule(
  environment: Tuition360AuthEnvironment,
): Tuition360AuthModuleAdapter {
  return {
    authorize: async (request, permission) => {
      const result = await authorizeTuition360Request(request, environment, permission);
      return result instanceof Response ? result : null;
    },
  };
}

export async function requireStateAuthorization(
  request: Request,
  authModule: Tuition360AuthModuleAdapter | undefined,
): Promise<Response | null> {
  if (!authModule) {
    return Response.json({ error: "auth_module_not_integrated" }, { status: 503 });
  }
  return authModule.authorize(request, TUITION360_STATE_PERMISSION);
}
