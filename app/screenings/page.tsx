import { AuthenticatedAppShell } from "../components/AuthenticatedAppShell";
import { ScreeningsIndexView } from "../components/ScreeningView";

export default function ScreeningsPage() {
  return (
    <AuthenticatedAppShell returnTo="/screenings">
      <ScreeningsIndexView />
    </AuthenticatedAppShell>
  );
}
