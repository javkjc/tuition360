import { AuthenticatedAppShell } from "../components/AuthenticatedAppShell";
import { LessonsView } from "../components/LessonsView";

export default function LessonsPage() {
  return (
    <AuthenticatedAppShell returnTo="/lessons">
      <LessonsView />
    </AuthenticatedAppShell>
  );
}
