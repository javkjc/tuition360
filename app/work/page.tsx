import { AppShell } from "../components/AppShell";
import { WorkQueueView } from "../components/WorkQueueView";

export default function WorkPage() {
  return (
    <AppShell>
      <WorkQueueView />
    </AppShell>
  );
}
