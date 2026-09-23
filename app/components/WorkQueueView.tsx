"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { buildWorkQueue, visibleWorkQueueForClient, type WorkItem, type WorkItemCategory } from "../data/work-queue";
import { fetchWorkQueueList } from "../data/work-queue-list";
import { useEduTrackDatabase, useTuition360Mode, useTuition360Permissions } from "../hooks/edu-track";
import { usePagination } from "../hooks/use-pagination";
import { PageHeader } from "./AppShell";
import { Icon, Pagination, Panel } from "./ui";

const CATEGORY_OPTIONS: ReadonlyArray<{ readonly value: WorkItemCategory | "all"; readonly label: string }> = [
  { value: "all", label: "All" },
  { value: "screening", label: "Screening" },
  { value: "parent_decision", label: "Parent Decision" },
  { value: "lesson_delivery", label: "Lesson Delivery" },
  { value: "reviews", label: "Reviews" },
  { value: "reports", label: "Reports" },
  { value: "curriculum", label: "Curriculum" },
];

const PAGE_SIZE = 25;

const CATEGORY_LABEL: Record<WorkItemCategory, string> = {
  screening: "Screening",
  parent_decision: "Parent Decision",
  lesson_delivery: "Lesson Delivery",
  reviews: "Reviews",
  reports: "Reports",
  curriculum: "Curriculum",
};

const WORK_ITEM_CATEGORIES: readonly WorkItemCategory[] = [
  "screening", "parent_decision", "lesson_delivery", "reviews", "reports", "curriculum",
];

function isWorkItemCategory(value: string | null): value is WorkItemCategory {
  return value !== null && (WORK_ITEM_CATEGORIES as readonly string[]).includes(value);
}

export function WorkQueueView() {
  const mode = useTuition360Mode();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  // Initial category can arrive via ?category= (e.g. a drill-down link from Insights) — after
  // that, filtering is purely local state, matching every other list filter in this app.
  const [category, setCategory] = useState<WorkItemCategory | "all">(() => {
    const fromUrl = searchParams.get("category");
    return isWorkItemCategory(fromUrl) ? fromUrl : "all";
  });

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Workspace / Work queue"
        title="Work queue"
        description="What needs your attention today, derived from real screening, enrolment, review, and report state."
      />
      <div className="filter-bar filter-bar-panel">
        <label className="search-field">
          <Icon glyph="⌕" /><span className="sr-only">Search work queue</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or item" />
        </label>
        <label className="select-field">
          <span className="sr-only">Category</span>
          <select value={category} onChange={(event) => setCategory(event.target.value as WorkItemCategory | "all")}>
            {CATEGORY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <Icon glyph="⌄" />
        </label>
      </div>
      {mode === "production"
        ? <ProductionWorkQueueTable query={query} category={category} />
        : <DemoWorkQueueTable query={query} category={category} />}
    </div>
  );
}

function matchesQuery(item: WorkItem, normalized: string): boolean {
  if (!normalized) return true;
  return item.title.toLowerCase().includes(normalized) || (item.studentInitial ?? "").toLowerCase().includes(normalized);
}

/** Demo mode: full derived array, client-side filter + usePagination slice — see ReviewsView's DemoReviewsTable for the same reasoning. */
function DemoWorkQueueTable({ query, category }: { query: string; category: WorkItemCategory | "all" }) {
  const db = useEduTrackDatabase();
  const mode = useTuition360Mode();
  const permissions = useTuition360Permissions();
  const normalized = query.trim().toLowerCase();
  const allItems = useMemo(() => visibleWorkQueueForClient(buildWorkQueue(db), mode, permissions), [db, mode, permissions]);
  const visibleItems = allItems.filter((item) => (category === "all" || item.category === category) && matchesQuery(item, normalized));
  const { page, pageCount, pageRows, goToPage } = usePagination(visibleItems, `${query}|${category}`);
  return (
    <WorkQueueTablePanel
      pageRows={pageRows}
      isEmpty={visibleItems.length === 0}
      footer={<div className="table-footer"><span>Showing {pageRows.length} of {visibleItems.length} records</span><Pagination page={page} pageCount={pageCount} onPageChange={goToPage} /></div>}
    />
  );
}

/** Production mode: server-searched, server-paginated (GET /api/work-queue) — see worker/work-queue-api.ts. */
function ProductionWorkQueueTable({ query, category }: { query: string; category: WorkItemCategory | "all" }) {
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [cursorsByPage, setCursorsByPage] = useState<Record<number, string | null>>({ 1: null });
  const [items, setItems] = useState<readonly WorkItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filterKey = `${debouncedQuery}|${category}`;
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
    fetchWorkQueueList({ cursor: cursorsByPage[page] ?? null, limit: PAGE_SIZE, q: debouncedQuery || undefined, category })
      .then((response) => {
        if (cancelled) return;
        setItems(response.items);
        setTotal(response.total);
        setLoading(false);
        if (response.nextCursor) setCursorsByPage((current) => ({ ...current, [page + 1]: response.nextCursor }));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Could not load the work queue.");
        setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <WorkQueueTablePanel
      pageRows={items}
      isEmpty={!loading && items.length === 0}
      loading={loading}
      loadError={loadError}
      footer={<div className="table-footer"><span>{loading ? "Loading…" : `Showing ${items.length} of ${total} records`}</span><Pagination page={page} pageCount={pageCount} onPageChange={setPage} /></div>}
    />
  );
}

function WorkQueueTablePanel({
  pageRows,
  isEmpty,
  loading,
  loadError,
  footer,
}: {
  pageRows: readonly WorkItem[];
  isEmpty: boolean;
  loading?: boolean;
  loadError?: string;
  footer: React.ReactNode;
}) {
  return (
    <Panel>
      {loadError ? <p className="table-secondary" role="alert">{loadError}</p> : null}
      <div className="admin-user-list">
        {pageRows.map((item) => <WorkQueueRow key={item.id} item={item} />)}
        {isEmpty && !loading && !loadError ? <p className="table-secondary">No items currently need attention.</p> : null}
      </div>
      {footer}
    </Panel>
  );
}

function WorkQueueRow({ item }: { item: WorkItem }) {
  return (
    <Link
      href={item.href}
      className="admin-user"
      aria-label={`${item.title}${item.studentInitial ? ` — Student ${item.studentInitial}` : ""}. ${item.reason} ${item.actionLabel}`}
    >
      <div className="avatar avatar-small">{item.studentInitial ?? "◈"}</div>
      <div>
        <strong>{item.title}</strong>
        <span>{CATEGORY_LABEL[item.category]} · {item.status}{item.studentInitial ? ` · Student ${item.studentInitial}` : ""}{item.referenceDate ? ` · Since ${item.referenceDate.slice(0, 10)}` : ""}</span>
      </div>
      <span className="button button-ghost button-compact">{item.actionLabel} <Icon glyph="→" /></span>
    </Link>
  );
}
