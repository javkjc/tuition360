"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { buildStudentRows } from "../data/selectors";
import { fetchStudentsList, type StudentListRow } from "../data/students-list";
import { useEduTrackDatabase, useTuition360Mode, useTuition360Permission } from "../hooks/edu-track";
import { usePagination } from "../hooks/use-pagination";
import { PageHeader } from "./AppShell";
import { Button, Icon, Pagination, Panel, ProgressBar, StatusPill } from "./ui";
import { StudentProfileForm } from "./T1Management";
import { ImportStudentsPanel } from "./ImportStudentsPanel";

const PAGE_SIZE = 25;

type StatusFilter = "All students" | "Active" | "Awaiting action" | "Completed";

function statusParam(filter: StatusFilter): "active" | "awaiting_action" | "completed" | undefined {
  switch (filter) {
    case "Active": return "active";
    case "Awaiting action": return "awaiting_action";
    case "Completed": return "completed";
    default: return undefined;
  }
}

function filterFromStatusParam(value: string | null): StatusFilter {
  switch (value) {
    case "active": return "Active";
    case "awaiting_action": return "Awaiting action";
    case "completed": return "Completed";
    default: return "All students";
  }
}

export function StudentsView() {
  const mode = useTuition360Mode();
  const canManage = useTuition360Permission("students.manage");
  const router = useRouter();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  // Initial filter can arrive via ?status= (e.g. a drill-down link from Insights) — after
  // that, filtering is purely local state, matching every other list filter in this app.
  const [filter, setFilter] = useState<StatusFilter>(() => filterFromStatusParam(searchParams.get("status")));
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const openStudent = (studentId: string) => router.push(`/students/${studentId}`);

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Workspace / Students"
        title="Students"
        description="Find a profile, review the journey, and take the next appropriate action."
        action={canManage ? (
          <div className="header-action-group">
            {mode === "production" ? (
              <Button variant="secondary" onClick={() => { setShowImport((current) => !current); setShowCreate(false); }}>
                {showImport ? "Close" : "Import CSV"} <Icon glyph={showImport ? "×" : "↑"} />
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => { setShowCreate((current) => !current); setShowImport(false); }}>
              {showCreate ? "Close" : "Add student"} <Icon glyph={showCreate ? "×" : "+"} />
            </Button>
          </div>
        ) : undefined}
      />
      {showImport && canManage && mode === "production" ? <ImportStudentsPanel onClose={() => setShowImport(false)} /> : null}
      {showCreate && canManage ? <Panel title="Add student" eyebrow="New profile"><StudentProfileForm onComplete={() => setShowCreate(false)} onCancel={() => setShowCreate(false)} /></Panel> : null}
      {mode === "production"
        ? <ProductionStudentsTable query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} onOpen={openStudent} />
        : <DemoStudentsTable query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} onOpen={openStudent} />}
    </div>
  );
}

type TableProps = {
  query: string;
  setQuery: (value: string) => void;
  filter: StatusFilter;
  setFilter: (value: StatusFilter) => void;
  onOpen: (studentId: string) => void;
};

/**
 * Demo mode has no real worker/D1 behind it (MemoryStorageAdapter holds
 * everything client-side already, and this route is server-rendered in
 * tests), so it keeps the original full-array client-side filter + the
 * existing usePagination client-side slice — there is no "unbounded fetch"
 * problem to fix here since nothing is fetched.
 */
function DemoStudentsTable({ query, setQuery, filter, setFilter, onOpen }: TableProps) {
  const db = useEduTrackDatabase();
  const rows = useMemo(() => buildStudentRows(db), [db]);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesQuery =
        !normalized ||
        row.student.id.toLowerCase().includes(normalized) ||
        row.student.initial.toLowerCase().includes(normalized) ||
        row.student.name.toLowerCase().includes(normalized);
      const matchesFilter = filter === "All students" || row.statusBucket === filter;
      return matchesQuery && matchesFilter;
    });
  }, [filter, query, rows]);
  const { page, pageCount, pageRows, goToPage } = usePagination(filtered, `${query}|${filter}`);

  return (
    <Panel className="table-panel">
      <div className="filter-bar">
        <label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search students</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or student ID" /></label>
        <label className="select-field"><span className="sr-only">Filter students</span><select value={filter} onChange={(event) => setFilter(event.target.value as StatusFilter)}><option>All students</option><option>Awaiting action</option><option>Active</option><option>Completed</option></select><Icon glyph="⌄" /></label>
      </div>
      <div className="table-meta"><span>Showing {filtered.length} of {rows.length} students</span></div>
      {filtered.length > 0 ? (
        <div className="responsive-table-wrap">
          <table className="data-table">
            <caption className="sr-only">Students and current curriculum progress</caption>
            <thead><tr><th>Student</th><th>Age</th><th>Programme</th><th>Stage</th><th>Progress</th><th>Latest activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{pageRows.map((row) => <StudentRow key={row.student.id} row={row} onOpen={() => onOpen(row.student.id)} />)}</tbody>
          </table>
        </div>
      ) : <EmptyRows hasFilters={Boolean(query.trim()) || filter !== "All students"} />}
      {filtered.length > 0 ? <div className="table-footer"><span>Showing {pageRows.length} of {filtered.length} records</span><Pagination page={page} pageCount={pageCount} onPageChange={goToPage} /></div> : null}
    </Panel>
  );
}

/**
 * Production mode: server-searched, server-paginated (GET /api/students/list)
 * — see worker/students-list-api.ts. Replaces "fetch every student, filter
 * in JS" with a bounded page fetched on demand.
 */
function ProductionStudentsTable({ query, setQuery, filter, setFilter, onOpen }: TableProps) {
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [cursorsByPage, setCursorsByPage] = useState<Record<number, string | null>>({ 1: null });
  const [items, setItems] = useState<readonly StudentListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // Debounce the raw search input so every keystroke doesn't fire a request —
  // the server does the filtering now (no client-side scan of a full array).
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  // Search/filter changes invalidate every previously-seen cursor and restart
  // at page 1. Resetting during render (rather than in an effect) matches the
  // same-shaped reset in use-pagination.ts and avoids a second render pass.
  const filterKey = `${debouncedQuery}|${filter}`;
  const [previousFilterKey, setPreviousFilterKey] = useState(filterKey);
  if (filterKey !== previousFilterKey) {
    setPreviousFilterKey(filterKey);
    setPage(1);
    setCursorsByPage({ 1: null });
  }

  // Same reasoning for the loading/error flip when a new request starts:
  // derived during render from the request's own identity, not set
  // imperatively at the top of the effect body.
  const requestKey = `${page}|${filterKey}`;
  const [pendingKey, setPendingKey] = useState(requestKey);
  if (pendingKey !== requestKey) {
    setPendingKey(requestKey);
    setLoading(true);
    setLoadError("");
  }

  useEffect(() => {
    let cancelled = false;
    fetchStudentsList({ cursor: cursorsByPage[page] ?? null, limit: PAGE_SIZE, q: debouncedQuery || undefined, status: statusParam(filter) })
      .then((response) => {
        if (cancelled) return;
        setItems(response.items);
        setTotal(response.total);
        setLoading(false);
        if (response.nextCursor) setCursorsByPage((current) => ({ ...current, [page + 1]: response.nextCursor }));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Could not load students.");
        setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Panel className="table-panel">
      <div className="filter-bar">
        <label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search students</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or student ID" /></label>
        <label className="select-field"><span className="sr-only">Filter students</span><select value={filter} onChange={(event) => setFilter(event.target.value as StatusFilter)}><option>All students</option><option>Awaiting action</option><option>Active</option><option>Completed</option></select><Icon glyph="⌄" /></label>
      </div>
      <div className="table-meta"><span>{loading ? "Loading…" : `Showing ${items.length} of ${total} students`}</span></div>
      {loadError ? <div className="form-error" role="alert">{loadError}</div> : null}
      {!loading && items.length > 0 ? (
        <div className="responsive-table-wrap">
          <table className="data-table">
            <caption className="sr-only">Students and current curriculum progress</caption>
            <thead><tr><th>Student</th><th>Age</th><th>Programme</th><th>Stage</th><th>Progress</th><th>Latest activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{items.map((row) => <StudentRow key={row.student.id} row={row} onOpen={() => onOpen(row.student.id)} />)}</tbody>
          </table>
        </div>
      ) : !loading ? <EmptyRows hasFilters={Boolean(query.trim()) || filter !== "All students"} /> : null}
      {!loading && items.length > 0 ? <div className="table-footer"><span>Showing {items.length} of {total} records</span><Pagination page={page} pageCount={pageCount} onPageChange={setPage} /></div> : null}
    </Panel>
  );
}

function StudentRow({ row, onOpen }: { row: StudentListRow; onOpen: () => void }) {
  return <tr className="clickable-row" onClick={onOpen} tabIndex={0} role="button" aria-label={`Open Student ${row.student.initial}`} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); } }}>
    <td data-label="Student"><div className="student-cell"><div className="avatar avatar-small">{row.student.initial}</div><div><strong>{row.student.name}</strong><span>Student {row.student.initial} · {row.student.id}</span></div></div></td>
    <td data-label="Age">{row.ageLabel}</td>
    <td data-label="Programme"><span className="table-primary">{row.programmeLabel}</span>{row.programmeCode ? <span className="table-secondary">{row.programmeCode}</span> : null}</td>
    <td data-label="Stage"><StatusPill tone={row.stageTone}>{row.stageLabel}</StatusPill></td>
    <td data-label="Progress"><div className="table-progress"><ProgressBar value={row.progressPercent} label={`${row.progressPercent}%`} /></div></td>
    <td data-label="Latest activity"><span className="table-secondary">{row.latestActivitySummary}</span></td>
    <td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open Student ${row.student.initial}`} onClick={(event) => { event.stopPropagation(); onOpen(); }}><Icon glyph="›" /></Button></td>
  </tr>;
}

function EmptyRows({ hasFilters }: { hasFilters: boolean }) {
  return <div className="empty-table"><div className="empty-mark">—</div><strong>{hasFilters ? "No students match your filters." : "No students yet."}</strong><span>{hasFilters ? "Try a different name, ID, or status." : "Add a student to begin building the centre's learner records."}</span></div>;
}
