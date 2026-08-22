import { AuthenticatedAppShell } from "../../components/AuthenticatedAppShell";
import { Student360View } from "../../components/Student360View";

export default async function StudentPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const { studentId } = await params;
  return (
    <AuthenticatedAppShell returnTo={`/students/${studentId}`}>
      <Student360View studentId={studentId} />
    </AuthenticatedAppShell>
  );
}
