import { AuthenticatedAppShell } from "../components/AuthenticatedAppShell";
import { ContentView } from "../components/ContentView";

export default function ContentPage() {
  return (
    <AuthenticatedAppShell returnTo="/content">
      <ContentView />
    </AuthenticatedAppShell>
  );
}
