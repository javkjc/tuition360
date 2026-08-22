import { ParentReportView } from "../../../components/ParentReportView";

export default async function ParentReportPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <ParentReportView token={token} />;
}
