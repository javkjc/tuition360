export const TUITION360_STATE_PERMISSION = "administration.manage" as const;

export interface Tuition360AuthModuleAdapter {
  authorize(request: Request, permission: string): Promise<Response | null>;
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
