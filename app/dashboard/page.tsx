import { AuthenticatedAppShell } from "../components/AuthenticatedAppShell";
import { DashboardClient } from "./DashboardClient";

export default function DashboardPage() {
  return (
    <AuthenticatedAppShell>
      <DashboardClient />
    </AuthenticatedAppShell>
  );
}
