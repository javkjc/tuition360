# @zeren/request-context

A small, dependency-free per-request correlation core: a stable request id
(propagated or minted), a minimal request context value, safe route/path
classification, and elapsed-time measurement. Extracted from Tuition360's
`worker/request-context.ts`, which every one of its routes already used
identically before this module existed — this is not new code, it's the
same code with a clean boundary drawn around it, and one real change: id
*minting* is now injected by the caller instead of imported directly.

## Why id minting is injected, not imported

The previous `worker/request-context.ts` imported `createRequestId` from
`@zeren/reusable-auth/logging` directly — the *only* symbol it used from
that package, and a one-line `` `request-${crypto.randomUUID()}` `` with no
authentication semantics of its own. Importing it directly made this module
depend on an authentication package for a completely unrelated reason
(string generation), and that dependency could not be declared correctly
here: `reusable-auth` is not published anywhere this package could resolve
it from in isolation.

So minting is now the caller's job: every function that needs a fresh id
takes a `RequestIdFactory` (`() => string`) argument. A consuming
application supplies its own — Tuition360's own `worker/request-context.ts`
still calls `createRequestId` from `@zeren/reusable-auth/logging`, exactly
as before, just at the integration layer instead of inside this package:

```
@zeren/request-context (this package, no auth dependency)
        ↑
worker/request-context.ts (Tuition360's integration layer)
        │
@zeren/reusable-auth/logging (createRequestId)
```

No behavior changed and no helper was reimplemented — `createRequestId`
still has exactly one implementation, it is just injected at the boundary
instead of imported inside the generic core.

## Purpose

Give any application with HTTP routes one place to get:

- a stable per-request correlation id, reused across the lifetime of one
  request, that never depends on which id-generation library the
  application happens to use
- a minimal, explicitly-propagated request context (`RequestContext`) —
  never a global or a singleton
- a safe route/path classification (`routeClassOf`) that collapses any path
  segment that is not a short, static, lowercase/hyphen word down to
  `:param`, so an id, a UUID, or an opaque token embedded in a path segment
  is never carried into a route label
- elapsed-time measurement relative to a context's own start time

## Non-goals

- **Not a logger.** No log emission, no redaction, no sink — those are an
  application/integration concern (in Tuition360, `worker/request-observability.ts`,
  which legitimately depends on `@zeren/reusable-auth/logging`'s
  `createRuntimeLogger` for structured, redacted log emission).
- **Not an id generator.** `RequestIdFactory` is injected, never implemented
  here.
- **Not an audit/actor model.** No concept of who made the request, what
  permission they used, or what they did — that is entirely the consuming
  application's concern.

## Public API

```ts
import {
  REQUEST_ID_HEADER,
  requestIdFor,
  buildRequestContext,
  elapsedMs,
  routeClassOf,
  type RequestContext,
  type RequestIdFactory,
} from "@zeren/request-context";

const requestId = requestIdFor(request, () => crypto.randomUUID());
const context = buildRequestContext(request, requestId);
```

## Maturity

Package-ready internal reusable boundary: packs and installs in isolation
from its real repository location, with no staged copy, and its own
declared dependency model is satisfied with zero runtime dependencies.
Awaiting a second real application before any cross-application claim.
