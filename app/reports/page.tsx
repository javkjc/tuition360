import { AuthenticatedAppShell } from "../components/AuthenticatedAppShell";
import { ReportsIndexView } from "../components/ReportsView";

export default function ReportsPage() {
  return (
    <AuthenticatedAppShell returnTo="/reports">
      <ReportsIndexView />
    </AuthenticatedAppShell>
  );
}
