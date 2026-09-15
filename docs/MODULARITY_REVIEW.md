# Modularity / reusable-module review — 2026-09-15

Goal: assess whether parts of Tuition360 have matured enough to become
clean internal modules or (later) reusable packages. This is not a
microservices exercise and does not propose splitting every large file —
the bar is "does this boundary make the product easier to reason about
and maintain," not "can this technically be a package."

## Module map (summary)

| Area | Key files | Notes |
| --- | --- | --- |
| Student/Guardian | `app/components/StudentsView.tsx`, `Student360View.tsx`, `app/lib/domain/{student,guardian}-validation.ts`, `app/data/students-list.ts` | Domain-specific, well-scoped. |
| Screening/Assessment | `ScreeningView.tsx`, `app/lib/domain/scoring.ts` | Weighted scoring + tier resolution; algorithm shape is generic, types are domain-bound. |
| Curriculum | `CurriculumView.tsx`, `curriculum-validation.ts`, `worker/curriculum-api.ts`, `worker/next-curriculum-api.ts` | Domain-specific. |
| Enrolment | `EnrolmentDetailView.tsx`, cross-cut into progress | Domain-specific. |
| Lesson Delivery | `LessonView.tsx`, `lesson-validation.ts`, `lesson-set-integrity.ts`, `worker/lesson-api.ts` | `lesson-set-integrity.ts` is already a genuine internal shared module (see below). |
| Take-home Notes | `TakeHomeSupport.tsx`, `take-home-validation.ts`, `worker/take-home-note-api.ts` | Domain-specific, self-contained. |
| Progress | `app/data/progress.ts` (436 lines) | Pure projection engine, no I/O, no owned state — reused by 3+ views. |
| Reviews | `ReviewsView.tsx`, `worker/review-api.ts` | Eligibility rules live centrally in `lesson-set-integrity.ts`. |
| Reports | `ReportsView.tsx` (391 lines: index table + version detail + share panel) | See viewer investigation below. |
| Report Sharing | `app/lib/domain/parent-share.ts`, `worker/share-api.ts` | Cohesive lifecycle, infra-coupled (repository/audit). |
| Parent Report View | `app/parent/report/[token]/page.tsx`, `app/components/ParentReportView.tsx`, `app/data/parent-report-api.ts`, `worker/parent-report.ts` | Guardian-facing, token-authenticated. See dedicated section below. |
| Audit/Activity | `@zeren/reusable-auth/logging` consumers in `worker/parent-report.ts`, `worker/share-api.ts` | Generic logger from the (out-of-scope) auth package; call sites are domain-specific. |
| Pagination | `worker/pagination.ts` (server keyset cursor), `app/hooks/use-pagination.ts` (client in-memory, unrelated contract) | See candidate #1 below. |
| Validation | `student-validation.ts`, `guardian-validation.ts`, `curriculum-validation.ts`, `lesson-validation.ts`, `take-home-validation.ts` | Each cohesive; no shared primitive layer — see candidate #9. |
| Status/lifecycle | `app/lib/domain/status-labels.ts` (194 lines) | Already the single canonical label/tone mapper; no further extraction needed. |
| Demo data/persistence | `app/data/{demo-repository,storage,seed,remote-storage}.ts` | Product/demo-specific; not reusable outside this app's demo mode. |

## Candidate modules and classification

| Candidate | Cohesion | Coupling | Test isolation | Reuse potential | Extraction risk | Domain vs generic | Classification |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Cursor pagination (`worker/pagination.ts`) | High | Low | High (already fuzz-tested) | High | Low | Generic | **A. EXTRACT NOW** |
| Paginated list-handler template (shared shape across `reports-list-api.ts`/`reviews-list-api.ts`/`lessons-list-api.ts`) | High | Medium (per-instantiation domain coupling) | Medium | High as a pattern | Low–Medium | Generic scaffold over domain fillers | B. Internal module boundary only |
| Status/lifecycle labels | High | Low | High | Low (copy is product text) | — | Domain-specific | D. Keep inline |
| Scoring/tier engine (`scoring.ts`) | High | Low | High | Medium (algorithm generic, types domain-bound) | Medium | Mixed | C. Potential future package (if genericized); D for now |
| Lesson-set integrity (`lesson-set-integrity.ts`) | High | Medium (domain types) | High | Low (internal reuse only, but real: shared by authorization *and* UI readiness) | Medium | Domain-specific | B. Internal module boundary only (already functions as one) |
| Progress engine (`app/data/progress.ts`) | High | Medium | High | Medium (3+ internal consumers) | Medium | Domain-specific | B. Internal module boundary only |
| Report/parent-report viewer | Low–Medium | High | Low | Low | High | Domain-specific + security-sensitive | D. Keep inline / not a clean extraction — see below |
| Demo persistence layer | Medium | Medium | Low | Low (demo/portfolio-specific) | Medium | Domain/product-specific | D. Keep inline |
| Validation primitives (currently missing, duplicated inline) | High per-file | Low | High | High if factored | Low | Generic | B. Internal module boundary only |
| Access-control glue (`worker/integration/access-control/*`) | High | Medium | Medium | Low (glue only; the generic mechanism is already the external auth package) | Medium | Domain-specific glue over a generic package | D. Keep inline |

Only **one** candidate scored A (EXTRACT NOW): the cursor-pagination
contract in `worker/pagination.ts`. It has no dependency on, and is not
depended on by, the parent-report/guardian view (see next section), so it
required no additional confirmation before proceeding.

## Document/Report viewer investigation (explicit answers)

**1. Does a coherent viewer abstraction exist today?** No — and it should
not be forced into one.

**2. What responsibilities does the code contain?** Two independent
render trees:
- **Staff view** (`ReportVersionDetailView` inside `ReportsView.tsx`,
  lines 155–222): full staff scope — `curriculumVersionId`, `reviewId`,
  internal share-status labels, a "Simulate parent access" preview, and
  share create/resend/revoke controls.
- **Guardian view** (`app/components/ParentReportView.tsx`, backed by
  `app/parent/report/[token]/page.tsx`, `app/data/parent-report-api.ts`,
  and the security-sensitive server path `worker/parent-report.ts`):
  parent-facing recommendation/decision UI, fetched either from
  client-side demo state or from the token-authenticated production
  endpoint.

The only code genuinely shared between the two is generic presentational
UI atoms (`Panel`, `StatusPill`, `ScoreBar`, `Button`, `Icon` in
`app/components/ui.tsx` — already properly shared, not report-specific)
and the 16-line pure predicate `isActiveParentShare` in
`app/lib/domain/parent-share.ts`.

**3. Should it be kept inline, an internal module, or a reusable package
candidate?** **Keep inline.** Building a unified `ReportViewer`/
`VersionedDocumentViewer` would require threading a "who is viewing"
concept through a shared component to gate which fields/actions render —
exactly the kind of implicit permission-check-inside-shared-component
pattern that risks staff-control leakage into the guardian path if a
future edit forgets a guard. The current explicit duplication (~2
independent, small render trees) is the safer design given what's at
stake, not an oversight.

**4. What would its API look like, hypothetically?** It would need to
accept a "viewer identity/permission" parameter distinguishing staff from
guardian, plus per-mode field allowlists — at which point the abstraction
is mostly re-implementing the current explicit `pick()` allowlist in
`worker/parent-report.ts` (lines 179–191) as a shared runtime check
instead of two separately-reviewable code paths. Not judged worth it here.

**5. What Tuition360-specific assumptions prevent broader reuse?** The
guardian path's entire security model — hashed bearer token as the sole
access credential (no staff/authenticated identity), fixed-window rate
limiting keyed on IP+token-prefix, `no-store, private` cache headers on
every response including errors, a field-level allowlist keeping staff
fields out of the guardian response, and `null`-actor audit semantics —
is specific to "guardian views a report via a mailed/shared link" and has
no generic equivalent to abstract toward.

### Security-sensitive logic inventory (for the record, not touched)

All in `worker/parent-report.ts` unless noted:
- Token decoding/validation (`decodeURIComponent` with explicit `URIError`
  handling; the hash-compare itself lives in
  `worker/repositories/d1-edutrack-repository.ts`'s `findParentReport`/
  `recordParentDecision`, the only two methods that intentionally bypass
  row-level staff scoping — "ownership is established entirely by the
  hashed share token," per its own comment).
- In-process rate limiting (documented as *not* a substitute for a
  Cloudflare edge rate-limiting rule — that's explicitly out of this
  session's scope).
- `assertSameOriginMutation()` CSRF guard on the decision-recording POST,
  from `@zeren/reusable-auth/security/request-security`.
- `withNoStore()` forcing `Cache-Control: no-store, private` on every
  response (success, 4xx, 500 alike).
- An explicit `pick()` field allowlist keeping staff-only fields
  (`authorTeacherId`, full guardian record, raw token, audit metadata) out
  of the guardian-facing JSON.
- `parentDecisionAudit()` building a structured `PARENT_DECISION_RECORDED`
  audit event with `actor: null` (correctly reflecting an unauthenticated
  guardian action).
- Method restriction (GET/POST only) and a failure-containment wrapper
  that always returns a generic 500 with `no-store` still applied.

**Explicit confirmation required by the task's standing rule:** none
needed in this pass. No candidate classified A (EXTRACT NOW) — only the
pagination contract — touches `worker/parent-report.ts`,
`app/components/ParentReportView.tsx`, `app/data/parent-report-api.ts`,
or the token-lookup repository methods. `worker/pagination.ts` is used
only by the four *list* endpoints; the parent-report endpoint does not
paginate anything and has no dependency on it. This was verified
explicitly (not assumed) before proceeding to extraction.

## Function-level duplication candidates

- **Strongest concrete duplication:** the `rowsById =
  new Map(build*Rows(...).map(...)); page.ids.flatMap(...)` projection
  snippet appears identically in `reports-list-api.ts`,
  `reviews-list-api.ts`, and `lessons-list-api.ts` — 3 exact copies.
  Addressed as part of the pagination-module extraction (see below).
- Two unrelated concepts share the name "pagination": `worker/pagination.ts`
  (server keyset cursor) vs. `app/hooks/use-pagination.ts` (client
  in-memory slicing). Not code duplication, but a naming collision —
  left as-is in this pass since renaming a client hook is outside the
  dependency/pagination-module scope and not required for the extraction.
- Validation files (`curriculum-validation.ts`,
  `student-validation.ts`, `guardian-validation.ts`,
  `lesson-validation.ts`, `take-home-validation.ts`) each hand-roll
  `value.trim().length === 0` / max-length checks with no shared
  `requireNonEmpty(value, max, label)` helper. Classified **B (internal
  module boundary only)** — genuine but low-priority; not selected for
  extraction this pass (see "Selected extraction" below — one module per
  session, per the task's own 1–2-candidate cap).

## Selected extraction: cursor-pagination module

Only the cursor-pagination contract was extracted, per the task's
2.8 instruction to select at most one or two EXTRACT NOW candidates and
because it was the only candidate that actually scored A. See the
"Extraction performed" section of the top-level session report for the
before/after structure, contract, and tests added.

## Explicit KEEP INLINE decisions (with reasons)

| Module | Reason |
| --- | --- |
| Report/parent-report viewer | Two responsibilities are genuinely different (staff full-scope vs. guardian token-scoped); a shared abstraction would need to smuggle a permission check inside shared rendering code, which is a worse security posture than the current explicit duplication. |
| Status/lifecycle labels | Already a single well-scoped file; the "duplication" it prevents is copy/vocabulary, which is 100% product-specific — no reuse potential, nothing to gain from further extraction. |
| Lesson-set integrity, Progress engine | Already function as internal modules (single file, single responsibility, reused internally); their coupling to domain types is real and appropriate — extracting further would just relocate code, not reduce coupling, since the types themselves are the coupling. |
| Access-control glue | The generic auth mechanism is already extracted (into `@zeren/reusable-auth`, out of this session's scope); what remains is deliberately Tuition360-specific glue (permission names, staff-identity resolution) with no reuse target. |
| Demo persistence layer | Exists specifically to let the product run without D1 for demos/portfolio mode; seed data and wiring are product-specific, not reusable by another application. |
| Scoring/tier engine | The weighting/tier algorithm shape is generic, but as written its types are domain-bound; genericizing it now would be speculative (no second consumer exists) — documented as a **future package candidate** if that changes, not extracted. |

## Final verdict

**MODULARITY: IMPROVED.** One genuine internal module map now exists
across the areas above; one clean, low-risk extraction (cursor pagination)
was completed with contract tests; several other cohesive internal
boundaries were confirmed already-correct (lesson-set integrity, progress
engine, status labels) rather than needlessly re-extracted; and the
report/parent-report viewer was explicitly evaluated and correctly kept
as two separate, independently-reviewable render paths given its security
sensitivity.
