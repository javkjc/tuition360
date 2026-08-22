import { useMemo, useState } from "react";
import type { LessonRecord, StudentRecord } from "../lib/demoData";
import { PageHeader } from "./AppShell";
import { Button, Icon, Panel, StatusPill } from "./ui";

type LessonRow = { student: StudentRecord; lesson: LessonRecord };

export function LessonsView({ students, onOpenLesson }: { students: StudentRecord[]; onOpenLesson: (studentId: string, lessonNumber: number) => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All lessons");
  const allLessons = useMemo(() => students.flatMap((student) => student.lessons.map((lesson) => ({ student, lesson }))), [students]);
  const visibleLessons = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return allLessons.filter(({ student, lesson }) => {
      const matchesQuery = !normalized || student.initial.toLowerCase().includes(normalized) || student.id.toLowerCase().includes(normalized) || lesson.title.toLowerCase().includes(normalized);
      const matchesFilter = filter === "All lessons" || (filter === "Completed" && lesson.status === "completed") || (filter === "In progress" && lesson.status === "current") || (filter === "Upcoming" && lesson.status === "upcoming");
      return matchesQuery && matchesFilter;
    });
  }, [allLessons, filter, query]);
  const nextLesson = allLessons.find(({ lesson }) => lesson.status === "current");
  const completedCount = allLessons.filter(({ lesson }) => lesson.status === "completed").length;
  const inProgressCount = allLessons.filter(({ lesson }) => lesson.status === "current").length;
  const upcomingCount = allLessons.filter(({ lesson }) => lesson.status === "upcoming").length;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Workspace / Lessons"
        title="Lessons"
        description="Review completed sessions and open the next lesson for any student."
        action={nextLesson ? <Button variant="primary" onClick={() => onOpenLesson(nextLesson.student.id, nextLesson.lesson.number)}>Open next lesson <Icon glyph="→" /></Button> : undefined}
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
            <tbody>{visibleLessons.map(({ student, lesson }) => <LessonRow key={`${student.id}-${lesson.number}`} student={student} lesson={lesson} onOpen={() => onOpenLesson(student.id, lesson.number)} />)}</tbody>
          </table>
        </div>
        {visibleLessons.length === 0 ? <div className="empty-table"><div className="empty-mark">—</div><strong>No lessons match your filters.</strong><span>Try a different student, lesson, or status.</span></div> : null}
        <div className="table-footer"><span>Showing {visibleLessons.length} records</span><div className="pagination"><Button variant="secondary" size="compact" disabled><Icon glyph="‹" /></Button><span className="page-number is-current">1</span><Button variant="secondary" size="compact" disabled><Icon glyph="›" /></Button></div></div>
      </Panel>
    </div>
  );
}

function LessonRow({ student, lesson, onOpen }: LessonRow & { onOpen: () => void }) {
  const isCompleted = lesson.status === "completed";
  const actionLabel = isCompleted ? "View lesson" : "Open lesson";
  return <tr className="clickable-row" onClick={onOpen} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onOpen(); }}>
    <td data-label="Student"><div className="student-cell"><div className="avatar avatar-small">{student.initial}</div><div><strong>Student {student.initial}</strong><span>{student.id}</span></div></div></td>
    <td data-label="Lesson"><span className="table-primary">Lesson {lesson.number}</span><span className="table-secondary">{lesson.title}</span></td>
    <td data-label="Programme"><span className="table-primary">{student.curriculum}</span><span className="table-secondary">{student.curriculumCode}</span></td>
    <td data-label="Status"><StatusPill tone={lesson.status === "completed" ? "teal" : lesson.status === "current" ? "blue" : "neutral"}>{lesson.status === "current" ? "In progress" : lesson.status}</StatusPill></td>
    <td data-label="Result">{isCompleted ? lesson.result : "Not recorded"}</td>
    <td data-label="Last activity"><span className="table-secondary">{isCompleted ? student.latestActivity : "Not started"}</span></td>
    <td className="row-action"><Button variant="ghost" size="compact" aria-label={`${actionLabel} for Student ${student.initial}, Lesson ${lesson.number}`} onClick={(event) => { event.stopPropagation(); onOpen(); }}><Icon glyph="›" /></Button></td>
  </tr>;
}
