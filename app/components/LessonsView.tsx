"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { buildLessonRows, type LessonRowModel } from "../data/selectors";
import { fetchLessonsList } from "../data/lessons-list";
import { lessonStatusLabel, lessonStatusTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useTuition360Mode } from "../hooks/edu-track";
import { usePagination } from "../hooks/use-pagination";
import { PageHeader } from "./AppShell";
import { Button, Icon, Pagination, Panel, StatusPill } from "./ui";

const PAGE_SIZE = 25;

function lessonStatusParam(filter: string): "completed" | "current" | "upcoming" | undefined {
  switch (filter) {
    case "Completed": return "completed";
    case "In progress": return "current";
    case "Upcoming": return "upcoming";
    default: return undefined;
  }
}

export function LessonsView() {
  const mode = useTuition360Mode();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All lessons");

  return mode === "production"
    ? <ProductionLessonsView query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} />
    : <DemoLessonsView query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} />;
}

type LessonsViewProps = {
  query: string;
  setQuery: (value: string) => void;
  filter: string;
  setFilter: (value: string) => void;
};

/** Demo mode keeps the full-array client-side filter + usePagination slice — see StudentsView's DemoStudentsTable for the same reasoning. */
function DemoLessonsView({ query, setQuery, filter, setFilter }: LessonsViewProps) {
  const db = useEduTrackDatabase();
  const router = useRouter();

  const allLessons = useMemo<readonly LessonRowModel[]>(
    () => buildLessonRows(db, [...db.lessonSessions].sort((a, b) => a.lessonOrder - b.lessonOrder)),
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
    <LessonsPageShell
      query={query}
      setQuery={setQuery}
      filter={filter}
      setFilter={setFilter}
      nextLesson={nextLesson}
      completedCount={completedCount}
      inProgressCount={inProgressCount}
      upcomingCount={upcomingCount}
      pageRows={pageRows}
      isEmpty={visibleLessons.length === 0}
      openLesson={openLesson}
      footer={<div className="table-footer"><span>Showing {pageRows.length} of {visibleLessons.length} records</span><Pagination page={page} pageCount={pageCount} onPageChange={goToPage} /></div>}
    />
  );
}

/** Production mode: server-searched, server-paginated (GET /api/lessons/list) — see worker/lessons-list-api.ts. Lessons is the highest-growth remaining resource, so this endpoint matters most among the three added this session. */
function ProductionLessonsView({ query, setQuery, filter, setFilter }: LessonsViewProps) {
  const router = useRouter();
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [cursorsByPage, setCursorsByPage] = useState<Record<number, string | null>>({ 1: null });
  const [items, setItems] = useState<readonly LessonRowModel[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filterKey = `${debouncedQuery}|${filter}`;
  const [previousFilterKey, setPreviousFilterKey] = useState(filterKey);
  if (filterKey !== previousFilterKey) {
    setPreviousFilterKey(filterKey);
    setPage(1);
    setCursorsByPage({ 1: null });
  }

  const requestKey = `${page}|${filterKey}`;
  const [pendingKey, setPendingKey] = useState(requestKey);
  if (pendingKey !== requestKey) {
    setPendingKey(requestKey);
    setLoading(true);
    setLoadError("");
  }

  useEffect(() => {
    let cancelled = false;
    fetchLessonsList({ cursor: cursorsByPage[page] ?? null, limit: PAGE_SIZE, q: debouncedQuery || undefined, status: lessonStatusParam(filter) })
      .then((response) => {
        if (cancelled) return;
        setItems(response.items);
        setTotal(response.total);
        setLoading(false);
        if (response.nextCursor) setCursorsByPage((current) => ({ ...current, [page + 1]: response.nextCursor }));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Could not load lessons.");
        setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const nextLesson = items.find(({ session }) => session.status === "current");
  const openLesson = (row: LessonRowModel) =>
    router.push(`/students/${row.studentId}/enrolments/${row.session.enrolmentId}/lessons/${row.session.id}`);

  return (
    <LessonsPageShell
      query={query}
      setQuery={setQuery}
      filter={filter}
      setFilter={setFilter}
      nextLesson={nextLesson}
      completedCount={null}
      inProgressCount={null}
      upcomingCount={null}
      pageRows={items}
      isEmpty={!loading && items.length === 0}
      loading={loading}
      loadError={loadError}
      openLesson={openLesson}
      footer={<div className="table-footer"><span>{loading ? "Loading…" : `Showing ${items.length} of ${total} records`}</span><Pagination page={page} pageCount={pageCount} onPageChange={setPage} /></div>}
    />
  );
}

function LessonsPageShell({
  query, setQuery, filter, setFilter, nextLesson, completedCount, inProgressCount, upcomingCount,
  pageRows, isEmpty, footer, openLesson, loading, loadError,
}: LessonsViewProps & {
  nextLesson: LessonRowModel | undefined;
  completedCount: number | null;
  inProgressCount: number | null;
  upcomingCount: number | null;
  pageRows: readonly LessonRowModel[];
  isEmpty: boolean;
  footer: ReactNode;
  openLesson: (row: LessonRowModel) => void;
  loading?: boolean;
  loadError?: string;
}) {
  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Workspace / Lessons"
        title="Lessons"
        description="Review completed sessions and open the next lesson for any student."
        action={nextLesson ? <Button variant="primary" onClick={() => openLesson(nextLesson)}>Open next lesson <Icon glyph="→" /></Button> : undefined}
      />
      {completedCount !== null ? (
        <div className="lesson-summary-grid">
          <div className="metric-card"><span>Completed lessons</span><strong>{completedCount}</strong><small className="metric-detail detail-teal">Session records saved</small></div>
          <div className="metric-card"><span>In progress</span><strong>{inProgressCount}</strong><small className="metric-detail detail-blue">Ready for teacher input</small></div>
          <div className="metric-card"><span>Upcoming</span><strong>{upcomingCount}</strong><small className="metric-detail detail-amber">Across the cohort</small></div>
        </div>
      ) : null}
      <Panel className="table-panel">
        <div className="filter-bar">
          <label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search lessons</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or lesson" /></label>
          <label className="select-field"><span className="sr-only">Filter lessons</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All lessons</option><option>Completed</option><option>In progress</option><option>Upcoming</option></select><Icon glyph="⌄" /></label>
        </div>
        {loadError ? <div className="form-error" role="alert">{loadError}</div> : null}
        <div className="responsive-table-wrap">
          <table className="data-table lessons-table">
            <caption className="sr-only">Lessons across the student cohort</caption>
            <thead><tr><th>Student</th><th>Lesson</th><th>Programme</th><th>Status</th><th>Result</th><th>Last activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{!loading && pageRows.map((row) => <LessonRow key={row.session.id} row={row} onOpen={() => openLesson(row)} />)}</tbody>
          </table>
        </div>
        {isEmpty ? <div className="empty-table"><div className="empty-mark">—</div><strong>No lessons match your filters.</strong><span>Try a different student, lesson, or status.</span></div> : footer}
      </Panel>
    </div>
  );
}

function LessonRow({ row, onOpen }: { row: LessonRowModel; onOpen: () => void }) {
  const { session } = row;
  const isCompleted = session.status === "completed";
  const actionLabel = isCompleted ? "View lesson" : "Open lesson";
  return <tr className="clickable-row" onClick={onOpen} tabIndex={0} role="button" aria-label={`${actionLabel} for Student ${row.studentInitial}, Lesson ${session.lessonOrder}`} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); } }}>
    <td data-label="Student"><div className="student-cell"><div className="avatar avatar-small">{row.studentInitial}</div><div><strong>Student {row.studentInitial}</strong><span>{row.studentId}</span></div></div></td>
    <td data-label="Lesson"><span className="table-primary">Lesson {session.lessonOrder}</span><span className="table-secondary">{session.title}</span></td>
    <td data-label="Programme"><span className="table-primary">{row.programme}</span>{row.programmeCode ? <span className="table-secondary">{row.programmeCode}</span> : null}</td>
    <td data-label="Status"><StatusPill tone={lessonStatusTone(session.status)}>{lessonStatusLabel(session.status)}</StatusPill></td>
    <td data-label="Result">{isCompleted ? session.resultSummary ?? "Recorded" : "Not recorded"}</td>
    <td data-label="Last activity"><span className="table-secondary">{isCompleted && session.conductedAt ? session.conductedAt.slice(0, 10) : "Not started"}</span></td>
    <td className="row-action"><Button variant="ghost" size="compact" aria-label={`${actionLabel} for Student ${row.studentInitial}, Lesson ${session.lessonOrder}`} onClick={(event) => { event.stopPropagation(); onOpen(); }}><Icon glyph="›" /></Button></td>
  </tr>;
}
