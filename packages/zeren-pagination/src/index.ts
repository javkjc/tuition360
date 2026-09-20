/**
 * Shared cursor-pagination contract for every paginated list endpoint in
 * this worker. One format, one clamp policy, applied uniformly so no two
 * endpoints invent slightly different pagination semantics (see 1.2 of the
 * pagination/sync redesign: "do not introduce pagination inconsistently
 * without documenting semantics").
 *
 * Cursor format: base64url of `${sortKey}\0${id}` — the last row's own
 * sort key and id, so pages resume with a stable keyset comparison
 * (`sortKey > cursor.sortKey OR (sortKey = cursor.sortKey AND id > cursor.id)`)
 * that stays correct even when rows are inserted between page requests.
 * Ties are always broken by `id` so ordering is deterministic even when the
 * sort key repeats (e.g. two students with the same name).
 */

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export type PageCursor = Readonly<{ readonly sortKey: string; readonly id: string }>;

export class InvalidCursorError extends Error {
  constructor() {
    super("invalid_cursor");
  }
}

// Strips lone (unpaired) UTF-16 surrogates, replacing each with U+FFFD.
// `encodeURIComponent` throws "URI malformed" on a lone surrogate, and sort
// keys are derived from free-text fields (student/guardian names, etc.) that
// are never guaranteed well-formed UTF-16 — found by M2 fuzz testing (see
// tests/m2-fuzz-validators.test.mjs: "encodeCursor/decodeCursor round-trip
// for hostile sortKey/id strings"). Valid surrogate *pairs* (e.g. emoji) are
// left untouched.
function sanitizeLoneSurrogates(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      // High surrogate: valid only if immediately followed by a low surrogate.
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value[i] + value[i + 1];
        i += 1;
      } else {
        out += "�";
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Low surrogate reached without a preceding high surrogate consuming it above — always lone.
      out += "�";
    } else {
      out += value[i];
    }
  }
  return out;
}

export function encodeCursor(cursor: PageCursor): string {
  const safeSortKey = sanitizeLoneSurrogates(cursor.sortKey);
  const safeId = sanitizeLoneSurrogates(cursor.id);
  return btoa(unescape(encodeURIComponent(`${safeSortKey}\0${safeId}`)));
}

export function decodeCursor(value: string): PageCursor {
  let decoded: string;
  try {
    decoded = decodeURIComponent(escape(atob(value)));
  } catch {
    throw new InvalidCursorError();
  }
  const separator = decoded.indexOf("\0");
  if (separator < 0) throw new InvalidCursorError();
  const sortKey = decoded.slice(0, separator);
  const id = decoded.slice(separator + 1);
  if (!id) throw new InvalidCursorError();
  return { sortKey, id };
}

export type ParsedPagination = Readonly<{
  readonly cursor: PageCursor | null;
  readonly limit: number;
  readonly q: string | null;
}>;

/**
 * Parses `cursor`/`limit`/`q` off a request URL with a fixed clamp policy.
 * Throws InvalidCursorError for a malformed cursor rather than silently
 * dropping it and returning page one — dropping it would be exactly the
 * "silent fallback to full-table behavior" 1.7 forbids (an unreadable
 * cursor would otherwise quietly restart at the beginning of the table).
 */
export function parsePagination(url: URL): ParsedPagination {
  const cursorParam = url.searchParams.get("cursor");
  const limitParam = url.searchParams.get("limit");
  const qParam = url.searchParams.get("q");
  const cursor = cursorParam ? decodeCursor(cursorParam) : null;
  const requestedLimit = limitParam ? Number.parseInt(limitParam, 10) : DEFAULT_PAGE_SIZE;
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.min(requestedLimit, MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE;
  const q = qParam && qParam.trim() ? qParam.trim() : null;
  return { cursor, limit, q };
}

/**
 * Projects a page of ids (in cursor order, from a repository's `list*Page`
 * result) onto the richer row objects a selector built for the current
 * in-memory database snapshot. An id absent from `rows` (a row that fell
 * out of scope between the id lookup and the selector build) is dropped
 * rather than throwing — the same silent-skip behavior every list endpoint
 * already relied on before this was extracted, so page rendering never
 * breaks over a single stale id. Order always follows `ids`, not `rows`.
 */
export function projectPage<TId, TRow>(
  ids: readonly TId[],
  rows: readonly TRow[],
  keyOf: (row: TRow) => TId,
): TRow[] {
  const rowsById = new Map(rows.map((row) => [keyOf(row), row] as const));
  return ids.flatMap((id) => {
    const row = rowsById.get(id);
    return row ? [row] : [];
  });
}
