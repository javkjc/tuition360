import { AuthenticatedAppShell } from "../../../../../../components/AuthenticatedAppShell";
import { LessonSessionView } from "../../../../../../components/LessonView";

export default async function LessonPage({
  params,
}: {
  params: Promise<{ studentId: string; enrolmentId: string; lessonId: string }>;
}) {
  const { studentId, enrolmentId, lessonId } = await params;
  return (
    <AuthenticatedAppShell returnTo={`/students/${studentId}/enrolments/${enrolmentId}/lessons/${lessonId}`}>
      <LessonSessionView
        studentId={studentId}
        enrolmentId={enrolmentId}
        lessonSessionId={lessonId}
      />
    </AuthenticatedAppShell>
  );
}
