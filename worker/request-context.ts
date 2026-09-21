import { createRequestId } from "@zeren/reusable-auth/logging";

/**
 * Z6 — one coherent place for the per-request correlation id, instead of
 * the same `request.headers.get("X-Request-Id") || crypto.randomUUID()`
 * expression independently repeated across worker/index.ts,
 * worker/session-api.ts, worker/parent-report.ts, and
 * worker/integration/access-control/route-guard.ts. Every one of those call
 * sites now goes through `requestIdFor` below.
 *
 * This is explicitly propagated, not a global — every function that needs a
 * request id takes it as a parameter (see `requestIdFor(request)` at each
 * call site), exactly as before. Nothing here introduces app-wide mutable
 * state.
 */
export const REQUEST_ID_HEADER = "X-Request-Id";

/**
 * The correlation id for one HTTP request. Reuses the id the outer
 * `worker.fetch()` wrapper minted and attached to the request (see
 * `mintRequestId`/`worker/index.ts`) so every log line, audit event, and
 * error response for one request shares one id end to end; falls back to a
 * freshly minted one for a handler invoked directly without going through
 * that wrapper — every existing test does this today, and stays
 * unaffected.
 */
export function requestIdFor(request: Request): string {
  return request.headers.get(REQUEST_ID_HEADER) || createRequestId();
}

/**
 * Mints the ONE canonical request id for an incoming request — called
 * exactly once, at the top of `worker.fetch()`, before the id is attached
 * to the request (as `X-Request-Id`) for every downstream layer to reuse
 * via `requestIdFor`.
 */
export function mintRequestId(): string {
  return createRequestId();
}

/**
 * Minimal request-level context: only what is broadly useful for
 * logging/audit correlation, not application state. Built once per request
 * and passed explicitly — see `buildRequestContext`'s call sites — never
 * stored on a global.
 */
export type RequestContext = Readonly<{
  readonly requestId: string;
  readonly method: string;
  readonly routeClass: string;
  readonly startedAt: number;
}>;

/**
 * A real static route word in this app (e.g. "students", "take-home-notes",
 * "access-control") is short, all-lowercase, and letters/hyphens only.
 * Capped at 20 characters as a deterministic backstop, not just a charset
 * check: a share token (48 lowercase hex characters — see
 * `randomToken()`/app/lib/domain/ids.ts) could in principle be all-digit-free
 * hex, so charset alone isn't a guaranteed exclusion, but no real route
 * segment is anywhere near this long.
 */
const STATIC_ROUTE_SEGMENT = /^[a-z][a-z-]{0,19}$/;

/**
 * `routeClass` deliberately strips path parameters (ids, tokens) rather
 * than logging the raw pathname verbatim in every caller — a share token or
 * a guardian-facing report token embedded in a path segment must never end
 * up in a log line. Collapses any path segment that isn't a short,
 * all-lowercase/hyphen "known route word" down to `:param`, which is a
 * coarser rule than allow-listing every route by hand but never leaks an
 * id/token shape (UUIDs, `request-<uuid>`, opaque share tokens) into logs.
 */
export function routeClassOf(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) => (segment === "" || STATIC_ROUTE_SEGMENT.test(segment) ? segment : ":param"))
    .join("/");
}

/** Builds the request-level context for one incoming request. `startedAt` uses `performance.now()`, the same clock `logApiRequest`'s latency measurement already uses. */
export function buildRequestContext(request: Request, requestId: string, startedAt: number = performance.now()): RequestContext {
  const url = new URL(request.url);
  return { requestId, method: request.method, routeClass: routeClassOf(url.pathname), startedAt };
}

/** Elapsed milliseconds since a `RequestContext` was built. */
export function elapsedMs(context: RequestContext, now: number = performance.now()): number {
  return now - context.startedAt;
}
