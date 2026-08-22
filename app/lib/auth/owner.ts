import { redirect } from "next/navigation";
import { getChatGPTUser, requireChatGPTUser, type ChatGPTUser } from "../../chatgpt-auth";
import { isOwnerEmail } from "./constants";

export async function requireOwner(returnTo: string): Promise<ChatGPTUser> {
  const user = await requireChatGPTUser(returnTo);
  if (!isOwnerEmail(user.email)) redirect("/dashboard");
  return user;
}

export async function getOwner(): Promise<ChatGPTUser | null> {
  const user = await getChatGPTUser();
  return user && isOwnerEmail(user.email) ? user : null;
}
