import { AppShell } from "../../../../components/AppShell";
import { ScreeningSessionView } from "../../../../components/ScreeningView";

export default async function ScreeningSessionPage({
  params,
}: {
  params: Promise<{ studentId: string; screeningId: string }>;
}) {
  const { studentId, screeningId } = await params;
  return (
    <AppShell>
      <ScreeningSessionView studentId={studentId} screeningId={screeningId} />
    </AppShell>
  );
}
