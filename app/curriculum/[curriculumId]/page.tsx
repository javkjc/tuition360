import { AppShell } from "../../components/AppShell";
import { CurriculumDetailView } from "../../components/CurriculumView";

export default async function CurriculumDefinitionPage({
  params,
}: {
  params: Promise<{ curriculumId: string }>;
}) {
  const { curriculumId } = await params;
  return (
    <AppShell>
      <CurriculumDetailView definitionId={curriculumId} />
    </AppShell>
  );
}
