# @zeren/request-context (candidate — not a package yet)

Package-readiness metadata for the request-context module, in the same
shape as `packages/zeren-pagination/README.md` and
`packages/zeren-test-harness/README.md`. Not in `packages/`: it is
`worker/request-context.ts` and `worker/request-observability.ts`. See
`docs/implementation/REQUEST_CONTEXT.md` for the full duplication-removed
write-up and the concrete credential-leak bug this module fixed (a
guardian-facing bearer share token logged via the raw request pathname);
this doc is the concise package-metadata summary.

## Purpose

Give any application one place to get:

- a single correlation id per HTTP request, propagated explicitly (not a
  global), reused end-to-end across logs/audit/error responses
  (`requestIdFor`, `mintRequestId`)
- a safe, credential-free "route class" derived from a raw pathname —
  collapses any path segment that isn't a short, known static route word
  down to `:param`, so an id or bearer token embedded in a path (e.g.
  `/api/parent/report/<token>`) never reaches a log line (`routeClassOf`)
- one structured, bounded per-request completion/slow-request log line
  (`logApiRequest`, `SLOW_REQUEST_THRESHOLD_MS`)

## Runtime

Cloudflare Workers (edge) and Node (tests). Uses `performance.now()` for
elapsed-time measurement (available in both). No filesystem, no database.

## Entry points

- `worker/request-context.ts` — `requestIdFor`, `mintRequestId`,
  `routeClassOf`, `buildRequestContext`, `elapsedMs`, the `RequestContext`
  type, `REQUEST_ID_HEADER`.
- `worker/request-observability.ts` — `logApiRequest`,
  `SLOW_REQUEST_THRESHOLD_MS`, the `RuntimeLogSink` type.

## Dependencies

`@zeren/reusable-auth/logging` (`createRequestId`, `createRuntimeLogger`) —
this module is a thin, safety-focused layer on top of that package's
logging primitives, not an independent logging implementation.

## Peer dependencies

None beyond `@zeren/reusable-auth`. No framework assumption, no domain
import (enforced by `tests/request-context-boundary.test.mjs`).

## Non-goals

- **Not an audit-event system.** Domain audit event definitions (action,
  category, outcome, target) stay entirely in Tuition360 code
  (`worker/t1-api.ts`'s `applicationAuditStatement`, etc.) — this module
  only supplies the correlation id they carry.
- **Not an actor/identity carrier.** `RequestContext` deliberately excludes
  actor identity, staff id, or permission scope — those live in
  `Tuition360AuthorizedRequest` (`worker/integration/access-control/route-guard.ts`),
  which is itself Tuition360-specific and out of this module's scope.
- **Not a general logging framework.** It does not wrap or replace
  `@zeren/reusable-auth`'s logger; it derives the two safe values
  (`requestId`, `routeClassOf`'s route class) that a caller passes into
  that logger's existing API.
- **Not configurable via environment.** `STATIC_ROUTE_SEGMENT` and
  `SLOW_REQUEST_THRESHOLD_MS` are module-level constants, not constructor
  parameters — flagged as a real, minor gap in
  `docs/implementation/ZEREN_FOUNDATION.md` (9.7), not fixed here to avoid
  an unrelated API change in a hardening-only session.

## Maturity

**Level 2** (per `docs/implementation/ZEREN_FOUNDATION.md`'s maturity
model): real internal consumers across `worker/index.ts`,
`worker/session-api.ts`, `worker/parent-report.ts`,
`worker/integration/access-control/route-guard.ts`, a real boundary test
(`tests/request-context-boundary.test.mjs`), a real fixed security bug
behind it. Not Level 3+: depends on `@zeren/reusable-auth` (not claimed
independent) and its own detailed doc self-declares "INTERNAL MODULE ONLY."
This session's security re-audit (`tests/log-leakage-audit.test.mjs`)
re-checked the same credential-in-log-line pattern against the newer
data-exchange upload/import/export/curriculum-import surfaces and found no
new instance of it — see the final report for the full write-up — which is
additional confirming evidence for the existing Level 2 classification, not
grounds to advance it further under this session's hard constraints.

## Why this isn't in `packages/` yet

Same reasoning as `@zeren/data-exchange` (see
`app/lib/data-exchange/README.md`): relocating would touch every one of its
four current call sites for a purely mechanical import-path change, with no
change to the module's own code. Deferred to a session where a second
application actually needs to depend on `@zeren/reusable-auth`'s logging
primitives the same way, which is the real question this module's
Level-2→3+ path depends on answering first.
