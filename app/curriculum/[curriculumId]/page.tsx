import { AuthenticatedAppShell } from "../../components/AuthenticatedAppShell";
import { CurriculumDetailView } from "../../components/CurriculumView";

export default async function CurriculumDefinitionPage({
  params,
}: {
  params: Promise<{ curriculumId: string }>;
}) {
  const { curriculumId } = await params;
  return (
    <AuthenticatedAppShell returnTo={`/curriculum/${curriculumId}`}>
      <CurriculumDetailView definitionId={curriculumId} />
    </AuthenticatedAppShell>
  );
}
