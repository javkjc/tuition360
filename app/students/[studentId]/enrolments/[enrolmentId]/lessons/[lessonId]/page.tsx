import { AppShell } from "../../../../../../components/AppShell";
import { LessonSessionView } from "../../../../../../components/LessonView";

export default async function LessonPage({
  params,
}: {
  params: Promise<{ studentId: string; enrolmentId: string; lessonId: string }>;
}) {
  const { studentId, enrolmentId, lessonId } = await params;
  return (
    <AppShell>
      <LessonSessionView
        studentId={studentId}
        enrolmentId={enrolmentId}
        lessonSessionId={lessonId}
      />
    </AppShell>
  );
}
