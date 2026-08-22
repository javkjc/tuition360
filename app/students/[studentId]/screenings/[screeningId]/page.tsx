import { AuthenticatedAppShell } from "../../../../components/AuthenticatedAppShell";
import { ScreeningSessionView } from "../../../../components/ScreeningView";

export default async function ScreeningSessionPage({
  params,
}: {
  params: Promise<{ studentId: string; screeningId: string }>;
}) {
  const { studentId, screeningId } = await params;
  return (
    <AuthenticatedAppShell returnTo={`/students/${studentId}/screenings/${screeningId}`}>
      <ScreeningSessionView studentId={studentId} screeningId={screeningId} />
    </AuthenticatedAppShell>
  );
}
