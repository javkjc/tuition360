import { requireOwner } from "../lib/auth/owner";
import { AdministrationClient } from "./AdministrationClient";

export const dynamic = "force-dynamic";

export default async function AdministrationPage() {
  await requireOwner("/administration");
  return <AdministrationClient />;
}
