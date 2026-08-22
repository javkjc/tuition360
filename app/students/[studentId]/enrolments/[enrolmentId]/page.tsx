import { AuthenticatedAppShell } from "../../../../components/AuthenticatedAppShell";
import { EnrolmentDetailView } from "../../../../components/EnrolmentDetailView";

export default async function EnrolmentPage({
  params,
}: {
  params: Promise<{ studentId: string; enrolmentId: string }>;
}) {
  const { studentId, enrolmentId } = await params;
  return (
    <AuthenticatedAppShell returnTo={`/students/${studentId}/enrolments/${enrolmentId}`}>
      <EnrolmentDetailView studentId={studentId} enrolmentId={enrolmentId} />
    </AuthenticatedAppShell>
  );
}
