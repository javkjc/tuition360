"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  isSearchQueryValid,
  normalizeSearchQuery,
  searchEduTrackDatabase,
  type SearchResultGroups,
} from "../data/search";
import { fetchGlobalSearch } from "../data/search-list";
import { useEduTrackDatabase, useTuition360Mode } from "../hooks/edu-track";
import { Icon } from "./ui";

interface FlatResult {
  readonly key: string;
  readonly group: string;
  readonly label: string;
  readonly detail: string;
  readonly href: string;
}

const EMPTY_GROUPS: SearchResultGroups = { students: [], guardians: [], curricula: [], reports: [] };

function flatten(groups: SearchResultGroups): FlatResult[] {
  const results: FlatResult[] = [];
  for (const student of groups.students) {
    results.push({ key: `student:${student.id}`, group: "Students", label: student.name, detail: student.status, href: student.href });
  }
  for (const guardian of groups.guardians) {
    if (!guardian.href) continue;
    results.push({ key: `guardian:${guardian.id}`, group: "Guardians", label: guardian.name, detail: guardian.studentName ? `${guardian.relationship} of ${guardian.studentName}` : guardian.relationship, href: guardian.href });
  }
  for (const curriculum of groups.curricula) {
    results.push({ key: `curriculum:${curriculum.id}`, group: "Curricula", label: curriculum.name, detail: curriculum.code, href: curriculum.href });
  }
  for (const report of groups.reports) {
    results.push({ key: `report:${report.id}`, group: "Reports", label: report.studentName ?? "Report", detail: report.displayType, href: report.href });
  }
  return results;
}

/**
 * Global search — find a student, guardian, curriculum, or report without
 * knowing an ID or navigating through a list first (N5). Production mode
 * fetches the bounded, permission-scoped GET /api/search; demo mode uses
 * the same contract computed client-side over the already-loaded snapshot
 * (searchEduTrackDatabase, app/data/search.ts) since there is no real
 * per-role gating to preserve in demo mode (same convention as the rest of
 * this app's demo/production split).
 */
export function GlobalSearch() {
  const mode = useTuition360Mode();
  const db = useEduTrackDatabase();
  const router = useRouter();
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [rawQuery, setRawQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [remoteGroups, setRemoteGroups] = useState<SearchResultGroups>(EMPTY_GROUPS);
  const [loadError, setLoadError] = useState("");

  const query = normalizeSearchQuery(rawQuery);
  const queryValid = isSearchQueryValid(query);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 200);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    // Nothing to fetch for an invalid query — the `groups` derivation below already falls
    // back to EMPTY_GROUPS for that case, so there's no stale state here to clear.
    if (mode !== "production" || !isSearchQueryValid(debouncedQuery)) return;
    let cancelled = false;
    fetchGlobalSearch(debouncedQuery)
      .then((response) => { if (!cancelled) { setRemoteGroups(response.groups); setLoadError(""); } })
      .catch((error: unknown) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : "Search failed."); });
    return () => { cancelled = true; };
  }, [mode, debouncedQuery]);

  const groups = useMemo(() => {
    if (!queryValid) return EMPTY_GROUPS;
    return mode === "production" ? remoteGroups : searchEduTrackDatabase(db, debouncedQuery);
  }, [mode, db, debouncedQuery, remoteGroups, queryValid]);

  const results = useMemo(() => flatten(groups), [groups]);
  const showEmptyState = queryValid && debouncedQuery === query && results.length === 0 && !loadError;
  // Clamped at read time instead of reset via a effect+setState pair: activeIndex only ever
  // needs to be valid for the *current* results, and a stale index for a previous result set
  // is harmless once clamped back into range (or to -1 when results are empty).
  const clampedActiveIndex = activeIndex >= 0 && activeIndex < results.length ? activeIndex : -1;

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setIsOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  function navigateTo(href: string) {
    setIsOpen(false);
    setRawQuery("");
    inputRef.current?.blur();
    router.push(href);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setIsOpen(false);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!isOpen) setIsOpen(true);
      setActiveIndex(results.length === 0 ? -1 : (clampedActiveIndex + 1) % results.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(results.length === 0 ? -1 : (clampedActiveIndex - 1 + results.length) % results.length);
      return;
    }
    if (event.key === "Enter") {
      if (clampedActiveIndex >= 0 && results[clampedActiveIndex]) {
        event.preventDefault();
        navigateTo(results[clampedActiveIndex].href);
      }
    }
  }

  const activeDescendant = clampedActiveIndex >= 0 && results[clampedActiveIndex] ? `${listboxId}-${clampedActiveIndex}` : undefined;

  return (
    <div className="global-search" ref={containerRef}>
      <label className="search-field global-search-field">
        <Icon glyph="⌕" /><span className="sr-only">Search students, guardians, curricula, or reports</span>
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeDescendant}
          value={rawQuery}
          onChange={(event) => { setRawQuery(event.target.value); setIsOpen(true); }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search students, guardians, curricula, reports…"
        />
      </label>
      {isOpen && rawQuery.length > 0 ? (
        <div className="global-search-panel" role="listbox" id={listboxId} aria-label="Search results">
          {!queryValid ? (
            <p className="table-secondary global-search-message">
              {query.length === 0 ? "Type at least 2 characters to search." : query.length < 2 ? "Type at least 2 characters to search." : "Search text is too long."}
            </p>
          ) : loadError ? (
            <p className="table-secondary global-search-message" role="alert">{loadError}</p>
          ) : showEmptyState ? (
            <p className="table-secondary global-search-message">No matches for &ldquo;{debouncedQuery}&rdquo;.</p>
          ) : (
            <ResultList results={results} activeIndex={clampedActiveIndex} listboxId={listboxId} onSelect={navigateTo} />
          )}
        </div>
      ) : null}
    </div>
  );
}

function ResultList({
  results,
  activeIndex,
  listboxId,
  onSelect,
}: {
  results: readonly FlatResult[];
  activeIndex: number;
  listboxId: string;
  onSelect: (href: string) => void;
}) {
  return (
    <>
      {results.map((result, index) => {
        const showGroupHeading = index === 0 || results[index - 1].group !== result.group;
        return (
          <div key={result.key}>
            {showGroupHeading ? <div className="global-search-group-label">{result.group}</div> : null}
            <Link
              id={`${listboxId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              href={result.href}
              className={`global-search-result ${index === activeIndex ? "is-active" : ""}`}
              onClick={(event) => { event.preventDefault(); onSelect(result.href); }}
            >
              <strong>{result.label}</strong>
              <span>{result.detail}</span>
            </Link>
          </div>
        );
      })}
    </>
  );
}
