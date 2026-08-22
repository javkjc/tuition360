import { asc, eq } from "drizzle-orm";
import { getDb } from "../../../../db";
import { userAccess } from "../../../../db/schema";
import { getOwner } from "../../../lib/auth/owner";
import { isOwnerEmail, normalizeEmail, OWNER_EMAIL } from "../../../lib/auth/constants";

export const dynamic = "force-dynamic";

type UserAccessPayload = {
  email: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readEmail(payload: unknown): string | null {
  if (!isRecord(payload) || typeof payload.email !== "string") return null;
  const email = normalizeEmail(payload.email);
  return isValidEmail(email) ? email : null;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function readPayload(request: Request): Promise<UserAccessPayload | null> {
  try {
    const payload: unknown = await request.json();
    const email = readEmail(payload);
    return email ? { email } : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

async function authorizeOwner(): Promise<Response | null> {
  const user = await getOwner();
  return user ? null : Response.json({ error: "Only the owner can manage user access." }, { status: 403 });
}

async function ensureOwnerAccess(): Promise<void> {
  const db = getDb();
  await db.insert(userAccess).values({ email: OWNER_EMAIL, status: "active" }).onConflictDoNothing();
}

function routeError(error: unknown): Response {
  const message = error instanceof Error ? error.message : "Unexpected error";
  return Response.json({ error: message }, { status: 500 });
}

export async function GET(): Promise<Response> {
  return getUsers().catch(routeError);
}

async function getUsers(): Promise<Response> {
  const denied = await authorizeOwner();
  if (denied) return denied;

  await ensureOwnerAccess();
  const db = getDb();
  const users = await db
    .select({ id: userAccess.id, email: userAccess.email, status: userAccess.status, createdAt: userAccess.createdAt })
    .from(userAccess)
    .where(eq(userAccess.status, "active"))
    .orderBy(asc(userAccess.email));
  return Response.json({ users });
}

export async function POST(request: Request): Promise<Response> {
  return addUser(request).catch(routeError);
}

async function addUser(request: Request): Promise<Response> {
  const denied = await authorizeOwner();
  if (denied) return denied;

  const payload = await readPayload(request);
  if (!payload) return Response.json({ error: "Enter a valid email address." }, { status: 400 });

  const db = getDb();
  await db
    .insert(userAccess)
    .values({ email: payload.email, status: "active" })
    .onConflictDoUpdate({
      target: userAccess.email,
      set: { status: "active", updatedAt: new Date().toISOString() },
    });
  return Response.json({ email: payload.email, status: "active" }, { status: 201 });
}

export async function DELETE(request: Request): Promise<Response> {
  return removeUser(request).catch(routeError);
}

async function removeUser(request: Request): Promise<Response> {
  const denied = await authorizeOwner();
  if (denied) return denied;

  const payload = await readPayload(request);
  if (!payload) return Response.json({ error: "Enter a valid email address." }, { status: 400 });
  if (isOwnerEmail(payload.email)) {
    return Response.json({ error: "The owner account cannot be removed." }, { status: 400 });
  }

  const db = getDb();
  await db
    .update(userAccess)
    .set({ status: "revoked", updatedAt: new Date().toISOString() })
    .where(eq(userAccess.email, payload.email));
  return Response.json({ email: payload.email, status: "revoked" });
}
