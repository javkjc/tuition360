export async function handleStateRequest(
  request: Request,
  database?: D1Database,
  authModule?: unknown,
): Promise<Response> {
  void request;
  void database;
  void authModule;
  return Response.json({ error: "state_api_gone" }, { status: 410, headers: { Allow: "GET" } });
}
