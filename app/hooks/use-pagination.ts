import { useMemo, useState } from "react";

export const DEFAULT_PAGE_SIZE = 10;

/**
 * Client-side pagination over an already-loaded row set. Pass a `resetKey`
 * that changes whenever the caller's search/filter inputs change so the
 * page resets to 1 instead of showing a now-unrelated page of results.
 * Resetting during render (rather than in an effect) avoids an extra render pass.
 */
export function usePagination<T>(rows: readonly T[], resetKey: unknown, pageSize: number = DEFAULT_PAGE_SIZE) {
  const [page, setPage] = useState(1);
  const [previousResetKey, setPreviousResetKey] = useState(resetKey);
  if (resetKey !== previousResetKey) {
    setPreviousResetKey(resetKey);
    setPage(1);
  }
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = useMemo(
    () => rows.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [rows, currentPage, pageSize],
  );
  return {
    page: currentPage,
    pageCount,
    pageRows,
    goToPage: (next: number) => setPage(Math.min(Math.max(1, next), pageCount)),
  };
}
