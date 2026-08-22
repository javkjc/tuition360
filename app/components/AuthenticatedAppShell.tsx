import type { ReactNode } from "react";
import { requireAllowedUser } from "../lib/auth/access";
import { AppShell } from "./AppShell";

export async function AuthenticatedAppShell({
  children,
  returnTo = "/dashboard",
}: {
  children: ReactNode;
  returnTo?: string;
}) {
  await requireAllowedUser(returnTo);
  return <AppShell>{children}</AppShell>;
}
