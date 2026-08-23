import { AppShell } from "../../components/AppShell";
import { Student360View } from "../../components/Student360View";

export default async function StudentPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const { studentId } = await params;
  return (
    <AppShell>
      <Student360View studentId={studentId} />
    </AppShell>
  );
}
