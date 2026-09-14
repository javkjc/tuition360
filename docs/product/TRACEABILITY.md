# Tuition360 — requirement traceability and acceptance criteria

This answers: "how do I know this requirement actually works?" It maps each
major product capability to its business rule, primary implementation area,
API/service, and representative (not exhaustive) high-value tests. For the
full test list, see `tests/` and `package.json`'s `test` script.

## 1. Traceability matrix

| Capability | Business rule | Primary implementation | API / service | Representative tests | Verification status |
|---|---|---|---|---|---|
| Student / guardian | A guardian can link to multiple students; reads stay scoped to the requested student | `app/services/edu-track-service.ts`, `worker/repositories/d1-edutrack-repository.ts` | `worker/t1-api.ts`, `/api/students*` | `tests/t1-domain.test.mjs`, `tests/t1-api.test.mjs`, `tests/student-guardian-validation.test.mjs` | Verified |
| Screening | Weighted scoring against a pinned assessment/rubric version; completion freezes result, tier, recommendation | `edu-track-service.ts` | `worker/t2-api.ts`, `/api/screenings*` | `tests/t2-domain.test.mjs`, `tests/t2-api.test.mjs`, `tests/t2-integrity-sqlite.test.mjs`, `tests/m2-fuzz-scoring.test.mjs` | Verified |
| Recommendation | Deterministic tier → curriculum version mapping; never recalculated later | `edu-track-service.ts` | `worker/t2-api.ts` (`/complete`) | `tests/t2-domain.test.mjs`, `tests/m2-fuzz-scoring.test.mjs` | Verified |
| Parent decision | Bound to exact share/student/guardian/curriculum version; cannot promote another version | `edu-track-service.ts` | `worker/t2-api.ts` (`/decision`), public `worker/parent-report.ts` | `tests/parent-report.test.mjs`, `tests/t2-api.test.mjs` | Verified |
| Curriculum versioning | Draft editable, published immutable, archive blocked with active enrolments | `edu-track-service.ts` | `worker/curriculum-api.ts`, `/api/curricula*` | `tests/t10-curriculum-admin.test.mjs`, mutation M1/M2 (`docs/M3_MUTATION_TESTING_REPORT.md`) | Verified |
| Enrolment | Pins exact curriculum version for life; status machine `recommended → parent_accepted → enrolled → in_progress → completed` | `edu-track-service.ts` | `worker/t1-api.ts`, `/api/enrolments*` | `tests/t1-domain.test.mjs`, `tests/t1-api.test.mjs`, `tests/domain.test.mjs` | Verified |
| Lesson delivery | Session bound to one enrolment/student/template; only current session editable; planned activities snapshotted at creation | `edu-track-service.ts`, `worker/lesson-api.ts`, `worker/lessons-list-api.ts` | `/api/lessons*`, `/api/lessons/start` | `tests/t2-api.test.mjs`, `tests/access-scope.test.mjs`, `tests/t11-golden-journey.test.mjs`, `tests/reviews-reports-lessons-pagination.test.mjs` | Verified |
| Take-home notes | Optional, independent of completion; content never in parent-facing report | `edu-track-service.ts`, `worker/take-home-note-api.ts` | `/api/take-home-notes*` | `tests/t4-domain.test.mjs`, `tests/t4-api.test.mjs`, `tests/t4-integrity-sqlite.test.mjs`, `tests/t4-remote-storage.test.mjs`, `tests/t4-demo.test.mjs` | Verified |
| Progress | Derived read-only projection across students/enrolments/curricula/screenings/lessons/notes/reviews | `worker/progress-api.ts` | `/api/students/:id/progress`, `/api/enrolments/:id/progress` | `tests/t5-domain.test.mjs`, `tests/t5-api.test.mjs`, `tests/t5-rendered.test.mjs` | Verified |
| Mid-stage review | Due at configured lesson number; does not gate further lessons | `edu-track-service.ts` | `worker/review-api.ts`, `/api/reviews*` | `tests/t6-domain.test.mjs`, `tests/t6-api.test.mjs`, `tests/t6-integrity-sqlite.test.mjs` | Verified |
| Final review | Sole authority for enrolment completion; final lesson alone does not complete it | `edu-track-service.ts` | `worker/review-api.ts` | `tests/t6-domain.test.mjs`, mutation M3 (`docs/M3_MUTATION_TESTING_REPORT.md`, flagged thin coverage) | Verified, thin coverage flagged |
| Reports | Immutable snapshot versions; correction creates new `current`, marks prior `superseded` | `edu-track-service.ts` | `/api/reports*` | `tests/t5-domain.test.mjs`, mutation M7 | Verified |
| Report sharing | Hashed token, mandatory 30-day expiry, resend = revoke+replace, explicit revoke, rate-limited public consumption | `edu-track-service.ts`, `worker/share-api.ts`, `worker/parent-report.ts` | `/api/reports/:id/share*`, `/api/parent/report/:token` | `tests/t9-report-sharing.test.mjs`, `tests/parent-report.test.mjs`, mutation M13/M14 | Verified |
| Next curriculum | Requires completed enrolment; exact provenance to the matched final review and finalized report | `edu-track-service.ts` | `worker/next-curriculum-api.ts`, `/api/enrolments/:id/next` | `tests/t7-next-curriculum.test.mjs`, `tests/t7-api.test.mjs`, mutation M4/M5/M6 (M6 was a real gap, closed) | Verified |
| RBAC | Application permission manifest validated against reusable registry; route-level permission checks | `worker/integration/access-control/*`, `@zeren/reusable-auth` | all `/api/*` routes | `tests/access-control-manifest.test.mjs`, `tests/access-scope.test.mjs`, `tests/auth-integration.test.mjs`, mutation M11 (real HTTP+JWT+SQLite) | Verified |
| Auditability | Business mutation + application audit event committed atomically in one D1 batch | `worker/repositories/d1-edutrack-repository.ts` | all mutating routes | `tests/observability.test.mjs`, integration tests per T-series (e.g. `t2-integrity-sqlite.test.mjs`) | Verified |
| Pagination | Deterministic cursor ordering with tiebreak; no full-collection scans on list routes | `worker/pagination.ts`, repository list methods | `/api/students`, `/api/enrolments`, `/api/reviews`, `/api/reports`, `/api/lessons` | `tests/pagination.test.mjs`, `tests/students-pagination.test.mjs`, `tests/reviews-reports-lessons-pagination.test.mjs`, `tests/m2-fuzz-pagination.test.mjs`, mutation M15 (real gap, closed) | Verified |
| Backup / recovery | Rehearsed backup/restore path over D1-shaped data | scripts + repository | n/a (operational) | `tests/backup-restore.test.mjs` | Verified locally; not yet rehearsed against real staging/production D1 — see `docs/product/RISKS.md` |

Golden-journey end-to-end coverage across nearly all of the above in one
continuous flow: `tests/t11-golden-journey.test.mjs`.

## 2. Acceptance criteria (product-level)

### Screening completion
- All required criteria for the pinned assessment version are scored.
- The overall score, tier, and (where applicable) recommendation are
  computed once, from the pinned rubric version, and frozen — not
  recalculated on a later read.
- A recommendation enrolment row is created and records the exact
  `sourceScreeningId` and recommended `curriculumVersionId`.
- Both `screenings.manage` and `enrolments.manage` are required, since
  completion creates the recommendation row.

### Curriculum publish
- Given a curriculum version in `draft`
- When it is published
- Then it becomes immutable (no further edits are accepted) and any prior
  `published` version of the same curriculum definition remains untouched
  (each version is independent, not superseded automatically).

### Parent decision
- Given an active, non-expired, non-revoked report share
- When the guardian records a decision through the token-bound route
- Then the decision is scoped to that exact share, student, guardian, and
  the exact recommended curriculum version already on the report/screening
- And the decision cannot promote a different curriculum version, even if
  one exists for the same student.

### Enrolment handoff
- Given a parent decision of `accepted`
- When staff (`enrolments.manage`) process the handoff
- Then an enrolment is created pinned to the exact recommended curriculum
  version, and the curriculum version cannot subsequently be changed by any
  update command.

### Lesson delivery
- Only the current session of an in-progress enrolment can be edited or
  completed.
- Saving progress never completes a session.
- Completing a session records `conductedAt`, preserves the final delivery
  data, and advances at most the next lesson.
- Completing the final lesson leaves the enrolment `in_progress` with
  `completedAt` still null.
- Repeated start/completion commands are idempotent — no duplicate sessions,
  no duplicate audit events.

### Final review completion
- All required lesson delivery for the enrolment's pinned curriculum version
  is complete.
- The review is in the correct lifecycle state (`due` / `in_progress`, not
  already `completed`).
- The resource revision supplied matches the current one (optimistic
  concurrency) — a stale revision is rejected, not silently overwritten.
- Completion creates an immutable report snapshot version.
- The enrolment transitions to `completed` atomically with the review and
  report — not as a separate, potentially-failing step.
- A retry of the same completion command cannot duplicate completion or
  create a second report version.

### Report sharing
- A report share is created with a hashed token (never client-supplied) and
  a mandatory 30-day expiry.
- Resend revokes the previous share and issues a new one; it never mutates
  an existing token's data.
- Revoke immediately invalidates the token for the public consumption
  route.
- Expired or revoked tokens, and tokens for the wrong student, all return
  the same safe not-found response — no distinguishing information is
  leaked.

### Next curriculum
- Requires the source enrolment to be `completed`.
- The matched final review's provenance (report, student, enrolment,
  curriculum version — all fields, not just existence) must agree with the
  finalized report before a next-curriculum recommendation is accepted.
- Creates a new enrolment; never reopens or mutates the completed one.
