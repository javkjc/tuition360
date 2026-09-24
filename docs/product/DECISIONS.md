# Tuition360 — decision register, scope, and non-goals

Every entry here traces to something that actually happened: a real commit,
a real test, or a specific prior session's documented finding. Where a real
alternative considered at the time could not be verified, this says so
explicitly rather than inventing one — a thin, honest entry is preferred
over a padded one.

## Decision register

### Versioned curricula instead of editing published curriculum
- **Context**: a curriculum (lesson sequence, review points, duration) needs
  to change over time without corrupting what already-enrolled students are
  being delivered against.
- **Chosen approach**: `CurriculumVersion` rows are draft → published →
  archived; only a draft is editable (`app/services/edu-track-service.ts`,
  guarded and confirmed under mutation testing as M1/M2 in
  `docs/M3_MUTATION_TESTING_REPORT.md`).
- **Reason**: an in-progress enrolment must keep delivering against the
  exact version it was pinned to.
- **Consequence / trade-off**: revising a curriculum requires authoring a
  new version rather than a quick in-place edit; old versions accumulate
  (archiving requires no active enrolments — see `docs/DOMAIN_INVARIANTS.md`).
- **Status**: implemented and enforced.

### New enrolment per curriculum cycle (no "continuing" an old enrolment)
- **Context / reason / consequence**: see `docs/product/PRODUCT.md` §3.
- **Options considered**: no documented alternative design (e.g. a mutable
  "current curriculum" pointer on one long-lived enrolment) was found in
  project history to have been prototyped or seriously evaluated; the
  version-pinning invariant (`docs/DOMAIN_INVARIANTS.md`) predates any
  next-curriculum work found in the commit log, so the new-enrolment shape
  appears to have been the only approach actually built, not one chosen over
  a documented alternative.
- **Status**: implemented; regression-covered (`tests/t7-next-curriculum.test.mjs`)
  and mutation-tested (M4/M5/M6, `docs/M3_MUTATION_TESTING_REPORT.md`).

### Final-review authority for enrolment completion
- **Context**: something must decide when an enrolment is "done."
- **Chosen approach**: only Final Review completion transitions an
  enrolment to `completed`; completing the last `LessonSession` does not
  (`docs/DOMAIN_INVARIANTS.md`, T3; enforced by `assertOpenLessonContext`
  and confirmed via mutation M3 in `docs/M3_MUTATION_TESTING_REPORT.md`,
  flagged there as "thin coverage" — caught by exactly one test).
- **Reason**: lesson delivery is a mechanical record of what was taught;
  review is the judgment call on whether the student is actually ready to
  finish, and those are deliberately kept as separate authorities.
- **Consequence / trade-off**: a fully-lessoned enrolment can sit
  `in_progress` waiting on a review that hasn't happened yet — this is
  intended, not a bug, but it means "all lessons done" is not by itself a
  useful completion signal in reporting.
- **Status**: implemented; `docs/M3_MUTATION_TESTING_REPORT.md` flags this
  rule's test coverage as thin (one test) and recommends it as a priority
  if the suite is extended further.

### Report snapshot/versioning instead of a mutable report
- **Chosen approach**: `ReportVersion` rows are immutable once created; a
  correction creates a new version with `status: current` and marks the
  prior one `superseded` (`docs/DOMAIN_INVARIANTS.md`; M7 in
  `docs/M3_MUTATION_TESTING_REPORT.md` confirms parent decisions can only be
  recorded against a `current` version).
- **Reason**: a report already shared with a parent must remain exactly what
  was shared, even if a later correction is needed.
- **Consequence / trade-off**: correcting a report never "fixes" the old
  one in place; both versions persist, and any share pointing at a
  superseded version is a deliberate historical artifact, not a dangling
  reference.
- **Status**: implemented.

### Read-only parent share link rather than a parent account
- **Chosen approach**: a hashed bearer token per report share, resolved by
  `GET /api/parent/report/:token`, with mandatory 30-day expiry, explicit
  revoke, and rate-limited public consumption
  (`docs/API_PERMISSIONS.md`, "Public parent-report route").
- **Reason**: parents need to see one report and record one decision, not
  manage an ongoing relationship with the system — this avoids building and
  securing a whole second identity/authentication surface for a low-frequency
  interaction.
- **Consequence / trade-off**: a parent cannot self-serve a history of past
  reports, log in from a new device without a fresh link, or manage multiple
  children under one login; every share is single-purpose and centre-issued.
- **Status**: implemented; the token itself is always server-generated —
  "never let the client generate or supply the guardian share token" is
  enforced (commit `c323e15`).

### Notes rather than assignment/submission tracking (take-home)
- **Context**: an earlier iteration framed take-home content as an
  assignment (implying due dates, submission, grading).
- **Chosen approach**: simplified to a plain, optional `TakeHomeNote`
  attached to a lesson session, with no submission or grading model.
- **Reason**: this session confirmed the actual history — commit `a36f8f3`
  ("Simplify take-home from assignment tracking to lesson notes") and the
  later rename in `8d414a2` ("Rename /api/assignments to
  /api/take-home-notes and its permission keys") — so this is a real,
  git-verifiable reversal of an earlier approach, not a speculative
  alternative.
- **Consequence / trade-off**: no student/parent-facing submission workflow
  exists or is planned as a near-term addition; take-home content stays
  staff-authored guidance only.
- **Status**: implemented; content is explicitly excluded from parent-facing
  reports (`docs/ARCHITECTURE.md`, T4) — only a count is surfaced.

### Derived progress instead of duplicated progress state
- **Chosen approach**: `/api/students/:id/progress` and
  `/api/enrolments/:id/progress` are read-only aggregating projections
  (`docs/API_PERMISSIONS.md`), not a separately-written "progress" field.
- **Reason**: a duplicated, separately-updated progress value can silently
  drift from the underlying lesson/review/report records it's supposed to
  summarize.
- **Consequence / trade-off**: progress reads require the full set of
  underlying read permissions (students, enrolments, curricula, screenings,
  lessons, take-home notes, reviews) since they aggregate across all of
  them — more permission surface for one read endpoint, in exchange for
  never being able to disagree with the records it's built from.
- **Status**: implemented.

### Server-side pagination strategy
- **Context**: `docs/RELEASE_RC1.md`'s known-debt register records that, as
  of the RC1 session, full-collection list routes (students, enrolments,
  screenings, reviews, reports, lessons) were genuine full-table scans
  backing a whole-app snapshot/sync protocol — confirmed and quantified
  (128ms median / 10.5MB payload at an 800-student synthetic dataset) and
  flagged as "the single largest piece of technical debt in the project" at
  that time.
- **Chosen approach**: a subsequent session ("L1: extend pagination/sync
  redesign to Reviews, Reports, Lessons", commit `5b68303`, preceded by
  `42af51e` for students) replaced the full-snapshot protocol with real
  server-side cursor pagination (`worker/pagination.ts`,
  `tests/students-pagination.test.mjs`,
  `tests/reviews-reports-lessons-pagination.test.mjs`), including a
  fuzz-tested ordering contract (`tests/m2-fuzz-pagination.test.mjs`) and a
  mutation-confirmed real-SQL ordering tiebreak fix (M15,
  `docs/M3_MUTATION_TESTING_REPORT.md`).
- **Reason**: the RC1 finding above.
- **Consequence / trade-off**: the client can no longer assume it holds the
  complete collection locally; every list view now pages, which changes the
  client-side filtering/search model that used to run over a full local
  snapshot.
- **Status**: implemented for students, enrolments, reviews, reports, and
  lessons.

### Permission-scoped staff access (RBAC via `@zeren/reusable-auth`)
- **Chosen approach**: identity, RBAC, and audit are owned entirely by the
  vendored `@zeren/reusable-auth` package; Tuition360 supplies only its
  application permission manifest and a narrow route-guard adapter
  (`docs/AUTH_INTEGRATION.md`).
- **Reason**: avoid re-implementing or forking identity/authorization
  logic inside the product application.
- **Consequence / trade-off**: any change to authentication/authorization
  semantics requires a new vendored package version, not a Tuition360-local
  code change — this is an explicit, hard constraint on this repository
  (see the standing project rule against modifying reusable-auth).
- **Status**: implemented; this session did not touch it, per that
  standing constraint.

### Current teacher row-scope assumption
- **Context**: whether a `TEACHER`'s data access should be scoped to only
  their assigned students, or to the whole centre roster.
- **Chosen approach**: permission-level, not assignment-scoped — a
  `TEACHER` holding `students.manage` can access students not assigned to
  them; row-level *ownership* scoping was fixed for a different, narrower
  purpose (`docs/ARCHITECTURE.md`, T2.6: "Teacher row scope remains an
  unresolved product decision: current authorization is permission-level
  and does not invent assignment-only access"; also see commit `c73497c`,
  "Fix C1: enforce row-level access scoping at the repository layer," which
  closed an IDOR-class cross-student leak, not a same-centre
  assigned-vs-unassigned distinction).
- **Reason**: this is documented in `docs/ARCHITECTURE.md` itself as an
  explicitly unresolved product decision — not a considered-and-rejected
  alternative, but an open one.
- **Consequence / trade-off**: any centre that wants teachers restricted to
  only their assigned students cannot get that from configuration today; it
  would require a real authorization-logic change to `route-guard.ts` /
  the repository scope condition — explicitly out of scope for this
  session's cosmetic-only fixes (see `docs/implementation/
  VARIABILITY_AND_CONFIGURATION.md`).
- **Status**: OPEN. Tracked in `docs/product/RISKS.md` as an open product
  decision, not silently resolved here.

### Local-first demo (Portfolio mode) behavior
- **Chosen approach**: a backend-free deterministic seed running entirely
  over the same `EduTrackService`/repository contracts as production,
  persisted to `localStorage` with a versioned schema key
  (`docs/PORTFOLIO_MODE.md`).
- **Reason**: allow zero-cost, zero-infrastructure public/static hosting of
  a faithful demo without a D1 binding, Cloudflare Access, or secrets.
- **Consequence / trade-off**: demo state is per-browser and resettable,
  never shared or durable across devices — it is explicitly not a second
  product mode with its own business rules, just a different storage
  adapter behind the identical service.
- **Status**: implemented.

### Why no unrelated attendance / payments / CRM modules exist
- **Chosen approach / reason**: the product's scope, from its earliest
  historical audit (`AUDIT.md`, itself explicitly labeled a stale, early
  snapshot) through every subsequent session, has stayed bounded to the
  screening → curriculum → lesson → review → report journey. No commit,
  design doc, or test anywhere in this repository's history builds toward
  attendance tracking, payments/invoicing, a CRM/lead pipeline, or
  messaging.
- **Options considered**: no documented evaluation of adding these modules
  was found; this is scope that was simply never taken on, not a feature
  that was proposed and deliberately rejected.
- **Consequence / trade-off**: a centre needing those capabilities today
  would need a separate tool alongside Tuition360, or a real (out-of-scope)
  extension of this product.
- **Status**: current scope boundary — see "Non-goals" below.

### Release-candidate identity retained at 0.9.0-rc.1 through P6
- **Context**: P6 (demo/portfolio release candidate) polished demo data,
  documentation, and UX presentation but did not change persistent schema,
  reopen correctness work, or reach any new release gate (staging/D1/Access
  verification remains the next gate, per `docs/product/RISKS.md`).
- **Chosen approach**: keep `package.json` at `0.9.0-rc.1` rather than
  advancing to `rc.2` or a new pre-release identifier.
- **Reason**: a version bump should mark a new release-candidate cut with
  its own gate criteria, not a documentation/demo-polish pass over the
  existing one. P6's own task brief frames it as preparing the *existing*
  RC for presentation, not producing a new one.
- **Consequence / trade-off**: the version string alone does not reflect
  that a demo/portfolio hardening pass happened between P5B and P7; that
  history lives in the git log and this decision register instead.
- **Status**: implemented (no version-file change made this session).

## Product scope and non-goals

### Current product (implemented, verified)

- Student/guardian records and relationships
- Screening: weighted scoring, deterministic tiering, pinned
  assessment/rubric versions
- Curriculum authoring and versioning (draft/publish/archive)
- Recommendation and staff-recorded parent decision
- Enrolment pinned to an exact curriculum version
- Lesson delivery (planned-activity snapshots, progress save, completion)
- Take-home notes (optional, staff-authored, not graded/submitted)
- Mid-stage and final review
- Immutable, versioned reports with correction-by-new-version
- Guardian report sharing (create/resend/revoke, mandatory expiry, public
  token consumption)
- Next-curriculum recommendation and re-enrolment
- RBAC/audit/identity via `@zeren/reusable-auth`
- Two runtime modes: Portfolio demo (backend-free) and production
  (Cloudflare Worker + D1, prepared but not yet deployed from this
  repository — see `docs/product/RISKS.md` and `docs/CASE_STUDY.md` §12)

### Intentionally out of scope (verified against current code/history, not speculative)

- **Accounting / payments / invoicing** — no billing entity, no payment
  gateway integration, no invoice model anywhere in the schema or domain
  types.
- **Attendance tracking** — lesson *delivery* is tracked (a `LessonSession`
  records what was taught and when), but there is no separate
  present/absent attendance register independent of that.
- **Timetable / scheduling** — no calendar, slot-booking, or recurring-time
  model; `startDate`/`expectedCompletionDate` on an enrolment are dates, not
  a schedule.
- **CRM / lead pipeline** — no pre-student "lead" or "enquiry" concept; the
  journey starts at `Student`, not at a marketing/sales funnel stage.
- **Messaging** — no in-app messaging or notification system between staff
  and guardians beyond the report-share mechanism itself.
- **Parent account portal** — see the decision register entry above; this
  is a deliberate, not merely unimplemented, boundary.
- **Student submission workflow** — take-home notes are staff-authored
  guidance, not a place for students/parents to submit work for grading.
- **AI features** — none implemented; none of the scoring, tiering, or
  recommendation logic is model-driven — it is deterministic rule/threshold
  evaluation (`app/services/edu-track-service.ts`).
- **Advanced analytics / BI** — the dashboard and progress projections are
  operational views over live records, not a reporting/analytics layer with
  aggregation, trends, or export.

These are described here as the current boundary, not as a roadmap or a
promise of future delivery.
