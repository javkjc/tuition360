"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { LessonSession } from "../lib/domain/types";
import { curriculumLabelFor } from "../data/selectors";
import { lessonStatusLabel, lessonStatusTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { usePagination } from "../hooks/use-pagination";
import { PageHeader } from "./AppShell";
import { Button, Icon, Pagination, Panel, StatusPill } from "./ui";

interface LessonRowModel {
  session: LessonSession;
  studentInitial: string;
  studentId: string;
  programme: string;
  programmeCode: string | null;
}

export function LessonsView() {
  const db = useEduTrackDatabase();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All lessons");

  const allLessons = useMemo<LessonRowModel[]>(
    () =>
      [...db.lessonSessions]
        .sort((a, b) => a.lessonOrder - b.lessonOrder)
        .map((session) => {
          const student = db.students.find((item) => item.id === session.studentId);
          return {
            session,
            studentInitial: student?.initial ?? "—",
            studentId: session.studentId,
            programme: curriculumLabelFor(db, session.enrolmentId),
            programmeCode: null,
          };
        }),
    [db],
  );

  const visibleLessons = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return allLessons.filter(({ studentInitial, studentId, session }) => {
      const matchesQuery =
        !normalized ||
        studentInitial.toLowerCase().includes(normalized) ||
        studentId.toLowerCase().includes(normalized) ||
        session.title.toLowerCase().includes(normalized);
      const matchesFilter =
        filter === "All lessons" ||
        (filter === "Completed" && session.status === "completed") ||
        (filter === "In progress" && session.status === "current") ||
        (filter === "Upcoming" && session.status === "upcoming");
      return matchesQuery && matchesFilter;
    });
  }, [allLessons, filter, query]);
  const { page, pageCount, pageRows, goToPage } = usePagination(visibleLessons, `${query}|${filter}`);

  const nextLesson = allLessons.find(({ session }) => session.status === "current");
  const completedCount = allLessons.filter(({ session }) => session.status === "completed").length;
  const inProgressCount = allLessons.filter(({ session }) => session.status === "current").length;
  const upcomingCount = allLessons.filter(({ session }) => session.status === "upcoming").length;

  const openLesson = (row: LessonRowModel) =>
    router.push(`/students/${row.studentId}/enrolments/${row.session.enrolmentId}/lessons/${row.session.id}`);

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Workspace / Lessons"
        title="Lessons"
        description="Review completed sessions and open the next lesson for any student."
        action={nextLesson ? <Button variant="primary" onClick={() => openLesson(nextLesson)}>Open next lesson <Icon glyph="→" /></Button> : undefined}
      />
      <div className="lesson-summary-grid">
        <div className="metric-card"><span>Completed lessons</span><strong>{completedCount}</strong><small className="metric-detail detail-teal">Session records saved</small></div>
        <div className="metric-card"><span>In progress</span><strong>{inProgressCount}</strong><small className="metric-detail detail-blue">Ready for teacher input</small></div>
        <div className="metric-card"><span>Upcoming</span><strong>{upcomingCount}</strong><small className="metric-detail detail-amber">Across the cohort</small></div>
      </div>
      <Panel className="table-panel">
        <div className="filter-bar">
          <label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search lessons</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or lesson" /></label>
          <label className="select-field"><span className="sr-only">Filter lessons</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All lessons</option><option>Completed</option><option>In progress</option><option>Upcoming</option></select><Icon glyph="⌄" /></label>
        </div>
        <div className="table-meta"><span>Showing {visibleLessons.length} of {allLessons.length} lesson records</span><span className="table-meta-right">Select a row to open the lesson record</span></div>
        <div className="responsive-table-wrap">
          <table className="data-table lessons-table">
            <caption className="sr-only">Lessons across the student cohort</caption>
            <thead><tr><th>Student</th><th>Lesson</th><th>Programme</th><th>Status</th><th>Result</th><th>Last activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{pageRows.map((row) => <LessonRow key={row.session.id} row={row} onOpen={() => openLesson(row)} />)}</tbody>
          </table>
        </div>
        {visibleLessons.length === 0 ? <div className="empty-table"><div className="empty-mark">—</div><strong>No lessons match your filters.</strong><span>Try a different student, lesson, or status.</span></div> : null}
        {visibleLessons.length > 0 ? <div className="table-footer"><span>Showing {pageRows.length} of {visibleLessons.length} records</span><Pagination page={page} pageCount={pageCount} onPageChange={goToPage} /></div> : null}
      </Panel>
    </div>
  );
}

function LessonRow({ row, onOpen }: { row: LessonRowModel; onOpen: () => void }) {
  const { session } = row;
  const isCompleted = session.status === "completed";
  const actionLabel = isCompleted ? "View lesson" : "Open lesson";
  return <tr className="clickable-row" onClick={onOpen} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onOpen(); }}>
    <td data-label="Student"><div className="student-cell"><div className="avatar avatar-small">{row.studentInitial}</div><div><strong>Student {row.studentInitial}</strong><span>{row.studentId}</span></div></div></td>
    <td data-label="Lesson"><span className="table-primary">Lesson {session.lessonOrder}</span><span className="table-secondary">{session.title}</span></td>
    <td data-label="Programme"><span className="table-primary">{row.programme}</span>{row.programmeCode ? <span className="table-secondary">{row.programmeCode}</span> : null}</td>
    <td data-label="Status"><StatusPill tone={lessonStatusTone(session.status)}>{lessonStatusLabel(session.status)}</StatusPill></td>
    <td data-label="Result">{isCompleted ? session.resultSummary ?? "Recorded" : "Not recorded"}</td>
    <td data-label="Last activity"><span className="table-secondary">{isCompleted && session.conductedAt ? session.conductedAt.slice(0, 10) : "Not started"}</span></td>
    <td className="row-action"><Button variant="ghost" size="compact" aria-label={`${actionLabel} for Student ${row.studentInitial}, Lesson ${session.lessonOrder}`} onClick={(event) => { event.stopPropagation(); onOpen(); }}><Icon glyph="›" /></Button></td>
  </tr>;
}
