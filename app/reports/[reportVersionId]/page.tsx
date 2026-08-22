import { AuthenticatedAppShell } from "../../components/AuthenticatedAppShell";
import { ReportVersionDetailView } from "../../components/ReportsView";

export default async function ReportVersionPage({
  params,
}: {
  params: Promise<{ reportVersionId: string }>;
}) {
  const { reportVersionId } = await params;
  return (
    <AuthenticatedAppShell returnTo={`/reports/${reportVersionId}`}>
      <ReportVersionDetailView reportVersionId={reportVersionId} />
    </AuthenticatedAppShell>
  );
}
