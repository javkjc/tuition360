/**
 * Z6/Z9/F8 — Tuition360's integration layer over the generic
 * `@zeren/request-context` core (packages/zeren-request-context).
 *
 * F8 found that the previous single-file `worker/request-context.ts`
 * imported `createRequestId` from `@zeren/reusable-auth/logging` directly —
 * the only symbol it used from that package, a one-line
 * `` `request-${crypto.randomUUID()}` `` with no authentication semantics of
 * its own — which made the generic-looking correlation/timing/route-class
 * logic depend on an authentication package for an unrelated reason, and
 * that dependency could not be declared correctly as a standalone package
 * (`reusable-auth` is not published anywhere it could resolve from in
 * isolation; see docs/implementation/ZEREN_FOUNDATION.md's F4 finding).
 *
 * The generic logic now lives in `packages/zeren-request-context`, which has
 * zero dependency on any authentication package — every function that needs
 * a fresh id takes an explicit `RequestIdFactory` argument. This file is the
 * one place that supplies the concrete factory (`createRequestId`, still the
 * exact same function, still Tuition360's real dependency on
 * `@zeren/reusable-auth` — nothing was reimplemented) and re-exports
 * everything else unchanged, so every existing call site
 * (`worker/index.ts`, `worker/session-api.ts`, `worker/parent-report.ts`,
 * `worker/integration/access-control/route-guard.ts`,
 * `worker/request-observability.ts`) needs no change.
 */
import { createRequestId } from "@zeren/reusable-auth/logging";
import {
  requestIdFor as genericRequestIdFor,
  REQUEST_ID_HEADER,
  routeClassOf,
  buildRequestContext,
  elapsedMs,
  type RequestContext,
} from "../packages/zeren-request-context/src/index";

export { REQUEST_ID_HEADER, routeClassOf, buildRequestContext, elapsedMs, type RequestContext };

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
  return genericRequestIdFor(request, createRequestId);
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
