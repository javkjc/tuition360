/**
 * @zeren/request-context — generic per-request correlation/timing/route
 * classification core.
 *
 * This module owns exactly what is broadly useful for logging/audit
 * correlation across ANY HTTP-serving application, and nothing else:
 *
 * - a stable per-request correlation id, reused across the lifetime of one
 *   request (falling back to a caller-supplied minting function when none
 *   was propagated in via header)
 * - a minimal, explicitly-propagated request context value (id, method,
 *   route class, start time) — never a global or a singleton
 * - a safe route/path classification (`routeClassOf`) that collapses any
 *   path segment that is not a short, static, all-lowercase/hyphen word down
 *   to `:param` — so an id, a UUID, or an opaque bearer-style token embedded
 *   in a path segment is never carried into a route label verbatim
 * - elapsed-time measurement relative to a context's own start time
 *
 * It deliberately holds NO dependency on any authentication/identity
 * package: id *minting* is intentionally not this module's job (a
 * cryptographically strong random id can come from many places), so every
 * function that needs one takes an explicit `RequestIdFactory` argument
 * rather than importing a concrete implementation. An application that
 * already has a request-id generator elsewhere (its own auth package, its
 * own logging package, or `crypto.randomUUID()` directly) supplies it here;
 * this module never reaches out to fetch one itself. See the consuming
 * application's own integration module for the concrete factory it injects.
 */

export const REQUEST_ID_HEADER = "X-Request-Id";

/** Mints a fresh, unique correlation id. Supplied by the caller — this module has no opinion on the id's shape beyond "a non-empty string". */
export type RequestIdFactory = () => string;

/**
 * The correlation id for one HTTP request. Reuses the id an outer wrapper
 * minted and attached to the request (via `REQUEST_ID_HEADER`) so every log
 * line, audit event, and error response for one request shares one id
 * end to end; falls back to `mintId()` for a request handled without going
 * through that wrapper (e.g. most unit tests).
 */
export function requestIdFor(request: Request, mintId: RequestIdFactory): string {
  return request.headers.get(REQUEST_ID_HEADER) || mintId();
}

/**
 * Minimal request-level context: only what is broadly useful for
 * logging/audit correlation, not application state. Built once per request
 * and passed explicitly by the caller — never stored on a global.
 */
export type RequestContext = Readonly<{
  readonly requestId: string;
  readonly method: string;
  readonly routeClass: string;
  readonly startedAt: number;
}>;

/**
 * A real static route word (e.g. a resource name in a REST-style path) is
 * short, all-lowercase, and letters/hyphens only. Capped at 20 characters as
 * a deterministic backstop, not just a charset check: an opaque identifier
 * or bearer-style token could in principle be all-digit-free hex too, so
 * charset alone isn't a guaranteed exclusion, but no real static route
 * segment is anywhere near this long.
 */
const STATIC_ROUTE_SEGMENT = /^[a-z][a-z-]{0,19}$/;

/**
 * `routeClassOf` deliberately strips path parameters (ids, tokens) rather
 * than returning the raw pathname verbatim — a bearer-style credential or an
 * opaque share token embedded in a path segment must never end up in a log
 * line unredacted. Collapses any path segment that isn't a short,
 * all-lowercase/hyphen "known route word" down to `:param`, which is a
 * coarser rule than allow-listing every route by hand but never leaks an
 * id/token shape into logs.
 */
export function routeClassOf(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) => (segment === "" || STATIC_ROUTE_SEGMENT.test(segment) ? segment : ":param"))
    .join("/");
}

/** Builds the request-level context for one incoming request. `startedAt` defaults to `performance.now()`, the clock latency measurement should use. */
export function buildRequestContext(request: Request, requestId: string, startedAt: number = performance.now()): RequestContext {
  const url = new URL(request.url);
  return { requestId, method: request.method, routeClass: routeClassOf(url.pathname), startedAt };
}

/** Elapsed milliseconds since a `RequestContext` was built. */
export function elapsedMs(context: RequestContext, now: number = performance.now()): number {
  return now - context.startedAt;
}
