import { AppShell } from "../../../../components/AppShell";
import { EnrolmentDetailView } from "../../../../components/EnrolmentDetailView";

export default async function EnrolmentPage({
  params,
}: {
  params: Promise<{ studentId: string; enrolmentId: string }>;
}) {
  const { studentId, enrolmentId } = await params;
  return (
    <AppShell>
      <EnrolmentDetailView studentId={studentId} enrolmentId={enrolmentId} />
    </AppShell>
  );
}
