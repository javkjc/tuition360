import { AppShell } from "../../components/AppShell";
import { ReportVersionDetailView } from "../../components/ReportsView";

export default async function ReportVersionPage({
  params,
}: {
  params: Promise<{ reportVersionId: string }>;
}) {
  const { reportVersionId } = await params;
  return (
    <AppShell>
      <ReportVersionDetailView reportVersionId={reportVersionId} />
    </AppShell>
  );
}
