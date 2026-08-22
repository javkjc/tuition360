import { AuthenticatedAppShell } from "../components/AuthenticatedAppShell";
import { CurriculumIndexView } from "../components/CurriculumView";

export default function CurriculumPage() {
  return (
    <AuthenticatedAppShell returnTo="/curriculum">
      <CurriculumIndexView />
    </AuthenticatedAppShell>
  );
}
