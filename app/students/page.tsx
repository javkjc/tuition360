import { AuthenticatedAppShell } from "../components/AuthenticatedAppShell";
import { StudentsView } from "../components/StudentsView";

export default function StudentsPage() {
  return (
    <AuthenticatedAppShell returnTo="/students">
      <StudentsView />
    </AuthenticatedAppShell>
  );
}
