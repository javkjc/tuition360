"use client";

import Link from "next/link";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { takeHomeContext, LessonTakeHomePanel } from "./TakeHomeSupport";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Panel, StatusPill } from "./ui";

export function AssignmentDetailView({ assignmentId }: { assignmentId: string }) {
  const database = useEduTrackDatabase();
  const assignment = database.takeHomeAssignments.find((item) => item.id === assignmentId);
  if (!assignment) return <NotFoundView title="Take-home assignment not found" description={`No take-home assignment ${assignmentId} exists.`} backHref="/assignments" backLabel="Back to take-home" />;
  const context = takeHomeContext(database, assignment);
  return (
    <div className="page-stack">
      <ContextualNavigation items={[{ label: "Take-home", href: "/assignments" }, { label: assignment.title || "Assignment" }]} backHref="/assignments" backLabel="Back to take-home" />
      <PageHeader eyebrow="Take-home assignment" title={assignment.title || "Take-home assignment"} description={`${context.student?.name ?? assignment.studentId} · ${context.curriculum?.name ?? "Curriculum"}`} />
      <div className="student-summary-strip"><div className="summary-item"><span>Student</span><strong>{context.student?.name ?? assignment.studentId}</strong><small>{assignment.studentId}</small></div><div className="summary-item"><span>Lesson</span><strong>{context.lesson ? `Lesson ${context.lesson.lessonOrder}` : "—"}</strong><small>{context.lesson?.title ?? "Source lesson unavailable"}</small></div><div className="summary-item"><span>Curriculum</span><strong>{context.curriculum?.name ?? "—"}</strong><small>{context.version ? `Pinned v${context.version.versionNumber}` : "—"}</small></div><div className="summary-item"><span>Status</span><strong><StatusPill tone={assignment.status === "completed" ? "teal" : "blue"}>{assignment.status}</StatusPill></strong><small>Assigned {assignment.assignedAt.slice(0, 10)}</small></div></div>
      <Panel title="Source lesson" action={context.lesson && context.enrolment ? <Link href={`/students/${assignment.studentId}/enrolments/${assignment.enrolmentId}/lessons/${context.lesson.id}`} className="button button-ghost button-compact">Open lesson</Link> : undefined}>
        <p>{context.lesson ? `This work is tied to Lesson ${context.lesson.lessonOrder}: ${context.lesson.title}.` : "The source lesson could not be resolved."}</p>
      </Panel>
      {context.lesson ? <LessonTakeHomePanel lessonSessionId={context.lesson.id} /> : null}
    </div>
  );
}
