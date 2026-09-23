# Request/audit context consolidation (Z6)

## Prior duplication, reconfirmed against current code

- **Request-id derivation** (`request.headers.get("X-Request-Id") || crypto.randomUUID()`, or the `createRequestId()` variant) was independently repeated in 5 places: `worker/index.ts` (twice), `worker/session-api.ts`, `worker/parent-report.ts`, and `worker/integration/access-control/route-guard.ts`. Two slightly different id shapes existed side by side (bare UUID vs. `request-<uuid>`).
- **Error-name extraction** (`error instanceof Error ? error.name : "UnknownError"`) was independently repeated **40 times across 22 files** — despite `@zeren/reusable-auth/auth` already exporting an equivalent `errorName()` function (used only by `worker/index.ts` and `route-guard.ts` before this session).
- **"Three independent environment-variable read sites"** from the earlier analysis could not be reproduced against current code. The only env-var reads in `worker/`/`app/lib` today (`APPLICATION_DISPLAY_NAME`, `TUITION360_MODE`, Cloudflare Access team domain/audience) are centre-display-name, demo-mode, and auth-provider configuration — three different, unrelated responsibilities, not three sites reading the same logging setting. Per the Z6 brief ("do not centralise unrelated configuration merely because it uses env vars"), nothing here was consolidated.
- **Safe logging** was already centralized upstream: `@zeren/reusable-auth`'s `createRuntimeLogger` redacts by key pattern (`token`, `secret`, `password`, `jwt`, `cookie`, `authorization`, …) and by value shape (bearer tokens, JWTs, `CF_Authorization` cookies) before every log line is emitted, and no `worker/`/`app/services` code calls `console.*` directly — every log call already goes through it. This was verified, not rebuilt.

## What was consolidated

- **`worker/request-context.ts`** (new): `requestIdFor(request)` (the 5 duplicate sites), `mintRequestId()` (the one true minting site in `worker.fetch`), and `routeClassOf(pathname)`.
- **`errorName(error)`**: the 40 inline duplicates now call the existing `@zeren/reusable-auth/auth` export instead of reimplementing it. No new Tuition360 code — just real reuse of what was already there.
- **A concrete finding, fixed**: `logApiRequest` (`worker/request-observability.ts`) logged the raw request pathname. The parent-report route is `/api/parent/report/<token>`, where `<token>` is the guardian-facing bearer share token (`randomToken()`, 48 hex characters) — so every parent-report request logged that bearer credential verbatim. `routeClassOf` now collapses any non-static path segment to `:param` before it reaches a log line, closing this. `tests/request-context.test.mjs` asserts the raw token never appears in the emitted log line.

## Request context contract

```ts
export type RequestContext = Readonly<{
  readonly requestId: string;
  readonly method: string;
  readonly routeClass: string;
  readonly startedAt: number;
}>;
```

Deliberately excludes actor identity and audit event shape: `authorizeTuition360Request`'s `Tuition360AuthorizedRequest` already carries `actor`/`staffId`/`scope` alongside `requestId`, and audit event definitions (`ApplicationAuditEvent`, `action`/`category`/`outcome`/`target`) are domain-specific and stay where they are (`worker/t1-api.ts`'s `applicationAuditStatement`, etc.) — `RequestContext` only owns what's genuinely generic across every route. It is explicitly built once per request and passed as a value (`buildRequestContext`), never stored on a global or singleton.

## Audit correlation

Unchanged in shape, confirmed still correct: every audit statement (`createAuditLogger(...).statement(...)`, `recordApplicationAuditEvent`) already receives `authorization.requestId` — the same id now produced by the single `requestIdFor` — so one HTTP request's log lines, audit event, and error response already shared one id before this session and continue to after it. Audit *event definitions* (what `action`/`category`/`target` mean for a curriculum publish vs. a student creation) remain entirely domain-specific and were not touched.

## Error mapping

Not changed. `authenticationFailure` (401/403 classification), `DomainError`/`InvalidDomainTransitionError` → 400, resource-conflict → 409, and `production_storage_unavailable` → 503 all still map to the exact same status codes as before — verified by the full existing test suite (409-conflict tests, validation-rejection tests, permission tests) plus `tests/request-context.test.mjs`. Nothing here was collapsed into one generic error mapper, since the categories genuinely need distinct semantics per the Z6 brief.

## Classification

**Superseded by F8** (see `docs/implementation/ZEREN_FOUNDATION.md`). F4 reproduced a real dependency-declaration defect: a staged `@zeren/request-context` package's `"@zeren/reusable-auth": "file:../zeren-reusable-auth.tgz"` could not resolve once installed as a nested dependency outside this repo. Inspection for F8 found the entire dependency existed for one symbol — `createRequestId`, a one-line `` `request-${crypto.randomUUID()}` `` with no authentication semantics of its own — so F8 chose **8.2 (separate the auth dependency to an application-level adapter)** over 8.3 (fixing the `file:` declaration): the generic correlation/timing/route-classification logic moved to `packages/zeren-request-context/` with **zero** dependency on any authentication package (id minting is injected via a `RequestIdFactory`), and `worker/request-context.ts` became a thin Tuition360 integration layer that supplies `createRequestId` from `@zeren/reusable-auth/logging` as the concrete factory — the exact same function, reused rather than reimplemented, just injected at the boundary instead of imported inside the generic core. `worker/request-observability.ts` remains an integration module (it legitimately depends on `@zeren/reusable-auth/logging`'s `createRuntimeLogger` for structured, redacted log emission) and was not moved into the package.

**PACKAGE-READY LEVEL 3**: `packages/zeren-request-context/` packs and installs in isolation from its real repository location with no staged copy, and its declared dependency model (none at runtime) is satisfied without installing `reusable-auth` at all. Still exactly one real application consuming it — "prove in second app" is not yet possible, so no cross-application or Level 4 claim.
