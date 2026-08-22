import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { userAccess } from "../../../db/schema";
import { requireChatGPTUser, type ChatGPTUser } from "../../chatgpt-auth";
import { isOwnerEmail, normalizeEmail } from "./constants";

export async function requireAllowedUser(returnTo: string): Promise<ChatGPTUser> {
  const user = await requireChatGPTUser(returnTo);
  if (isOwnerEmail(user.email)) return user;

  let isActive = false;
  try {
    const { getDb } = await import("../../../db");
    const [access] = await getDb()
      .select({ id: userAccess.id })
      .from(userAccess)
      .where(
        and(
          eq(userAccess.email, normalizeEmail(user.email)),
          eq(userAccess.status, "active"),
        ),
      )
      .limit(1);
    isActive = Boolean(access);
  } catch (error) {
    if (error instanceof Error) isActive = false;
  }

  if (!isActive) redirect("/access-denied");
  return user;
}
