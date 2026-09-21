import { createRuntimeLogger } from "@zeren/reusable-auth/logging";
import { routeClassOf } from "./request-context";

/**
 * Above this, a request gets a second, WARN-level log entry so slow requests
 * are easy to grep for locally without needing an external APM. Picked as a
 * round number well above normal request latency (the L1 perf proof's
 * heaviest real read, /api/lessons at 800 students, is well under this) but
 * low enough to catch a real regression before a user notices.
 */
export const SLOW_REQUEST_THRESHOLD_MS = 1000;

export type RuntimeLogSink = Readonly<{
  readonly info: (message: string) => void;
  readonly warn: (message: string) => void;
  readonly error: (message: string) => void;
}>;

/**
 * One structured log line per API request — route, method, request id,
 * outcome, latency — so "what happened, how long did it take" is answerable
 * locally without external monitoring (2.3/2.4). Deliberately logs only a
 * path CLASS (`routeClassOf`, Z6), never the raw pathname or full URL: a
 * query string on a route like /api/students/list?q=... can carry a
 * searched name, and a raw path segment can itself be a bearer credential
 * (the parent-report route embeds its share token directly in the path,
 * `/api/parent/report/<token>`) — both are exactly the kind of PII/secret
 * this must not put in logs (see 2.3's "avoid... guardian contact data").
 * Accepts an optional sink so tests can capture the emitted envelopes
 * without intercepting console.*.
 */
export function logApiRequest(request: Request, response: Response, requestId: string, latencyMs: number, sink?: RuntimeLogSink): void {
  const pathname = new URL(request.url).pathname;
  const logger = createRuntimeLogger({ requestId, ...(sink ? { sink } : {}) });
  const fields = { route: routeClassOf(pathname), method: request.method, status: response.status, outcome: response.status < 400 ? "success" : "failure", latencyMs: Math.round(latencyMs) };
  logger.info({ event: "tuition360.request.completed", fields });
  if (latencyMs > SLOW_REQUEST_THRESHOLD_MS) {
    logger.warn({ event: "tuition360.request.slow", fields: { ...fields, thresholdMs: SLOW_REQUEST_THRESHOLD_MS } });
  }
}
