# @zeren/pagination

A small, dependency-free cursor-pagination contract: cursor encode/decode,
page-size clamping, and id-to-row projection. Extracted from Tuition360's
`worker/pagination.ts`, which every one of its list endpoints already used
identically before this module existed (see "Current adapters/features"
below) — this is not new code, it's the same code with a clean boundary
drawn around it.

## Purpose

Give any application with a paginated list endpoint one place to get:

- a stable, tamper-resistant opaque cursor format
- a single page-size clamp policy (so no two endpoints in an app invent
  slightly different pagination semantics)
- a keyset-pagination tiebreak convention that stays correct when rows are
  inserted between page requests
- a safe way to turn an ordered list of ids into an ordered list of the
  richer row objects a caller already has in memory

## Non-goals

- **Not a query builder.** It does not know SQL, D1, Drizzle, or any other
  storage layer. The caller is responsible for turning a `PageCursor` into
  a `WHERE sortKey > ? OR (sortKey = ? AND id > ?)`-shaped query (or
  equivalent) against their own schema.
- **Not a response envelope.** It does not define `{ items, nextCursor,
  pageSize, total }` or any other response shape — that's an application
  concern, since different apps want different envelope fields.
- **Not a filter DSL.** Domain-specific filters (status, category, search
  text, etc.) are the caller's responsibility to parse and apply; this
  module only owns `cursor`, `limit`, and a generic free-text `q` param.
- **Not a framework.** No plugin system, no dependency injection, no
  registry. Five plain functions and two types.

## Public API

```ts
export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export type PageCursor = Readonly<{ readonly sortKey: string; readonly id: string }>;

export class InvalidCursorError extends Error {}

export function encodeCursor(cursor: PageCursor): string;
export function decodeCursor(value: string): PageCursor; // throws InvalidCursorError

export type ParsedPagination = Readonly<{
  readonly cursor: PageCursor | null;
  readonly limit: number;
  readonly q: string | null;
}>;

export function parsePagination(url: URL): ParsedPagination;

export function projectPage<TId, TRow>(
  ids: readonly TId[],
  rows: readonly TRow[],
  keyOf: (row: TRow) => TId,
): TRow[];
```

## Invariants

- `parsePagination` **clamps** an oversized `limit` to `MAX_PAGE_SIZE`
  rather than honoring it — a caller can never request "everything."
- A missing, zero, negative, or non-numeric `limit` falls back to
  `DEFAULT_PAGE_SIZE` — never "no limit."
- A malformed cursor **throws** `InvalidCursorError` rather than silently
  resetting to page one. Silently falling back to page one is exactly the
  kind of "quiet full-table restart" this module exists to prevent.
- Cursor ties are always broken by `id`, so ordering stays deterministic
  even when the sort key repeats (e.g. two rows with the same display
  name).
- `projectPage` preserves the order of `ids`, not the order of `rows`, and
  silently drops an id with no matching row rather than throwing — a row
  that fell out of scope between an id lookup and a row-selector build
  should never break page rendering.

## Error model

The only error this module throws is `InvalidCursorError`, from
`decodeCursor`/`parsePagination`, for a cursor that isn't valid base64url,
doesn't decode to `sortKey\0id`, or is missing an id. Every other input is
handled by clamping or falling back to a default — see Invariants above.

## Extension mechanism

There isn't one, deliberately. If a future consumer needs a different
tiebreak strategy or cursor encoding, that's a sign of a second module, not
a configuration option on this one — see "Non-goals."

## Example integration

```ts
import { parsePagination, encodeCursor, projectPage, InvalidCursorError } from "@zeren/pagination";

async function handleList(request: Request) {
  const url = new URL(request.url);
  let parsed;
  try {
    parsed = parsePagination(url);
  } catch (error) {
    if (error instanceof InvalidCursorError) return new Response("invalid_cursor", { status: 400 });
    throw error;
  }

  // Application-owned: turn parsed.cursor/limit into a keyset SQL query.
  const ids = await myRepository.listIdsAfter(parsed.cursor, parsed.limit);
  const rows = await myRepository.loadRows(ids);
  const page = projectPage(ids, rows, (row) => row.id);

  const nextCursor = page.length === parsed.limit
    ? encodeCursor({ sortKey: mySortKeyOf(page.at(-1)), id: page.at(-1).id })
    : null;

  return Response.json({ items: page, nextCursor });
}
```

## Current adapters/features

Consumed today (via `worker/pagination.ts`, a thin re-export — see the
Tuition360 integration note below) by:

- `worker/students-list-api.ts`
- `worker/reviews-list-api.ts`
- `worker/reports-list-api.ts`
- `worker/lessons-list-api.ts`
- `worker/work-queue-api.ts` (uses `parsePagination`/`encodeCursor`/
  `InvalidCursorError`, not `projectPage`)
- `worker/repositories/d1-edutrack-repository.ts` (imports only the
  `PageCursor` type, for its own `list*Page` method signatures)

No other adapters exist yet. Nothing here is hypothetical — every function
above is exercised by production Tuition360 code today.

## Tuition360 integration note

Tuition360 does not import from `@zeren/pagination` by package name yet —
there is no npm workspace wired up for it. `worker/pagination.ts` is a
one-line re-export (`export * from "../packages/zeren-pagination/src/index"`)
so every existing call site keeps working unchanged. This keeps the
extraction behavior-neutral: the boundary is real (see
`test/no-domain-import.test.mjs`), but promoting it to an actual installed
package (mirroring `@zeren/reusable-auth`'s `file:packages/*.tgz` +
subpath-exports convention) is a separate, later step once a second
consuming application exists to prove the packaging is worth it.

## Future candidates

Not built, and not planned unless a second application actually needs them:

- A generic `PaginatedResponse<T>` envelope type — deliberately left out
  because Tuition360's five call sites don't even agree on one shape today
  (see the Z1 capability inventory), so standardizing one from a single
  app would be guessing.
- A shared keyset-SQL query builder — this module intentionally stops at
  the cursor/clamp/projection layer and leaves SQL to the caller.
