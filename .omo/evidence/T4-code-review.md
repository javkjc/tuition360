# T4 code-quality review

- **Scope reviewed:** current uncommitted Tuition360 T4 take-home diff.
- **Verdict:** `BLOCK`
- **Recommendation:** `REQUEST_CHANGES`
- **Skill-perspective check:** ran. I read and applied `omo:programming` (including its TypeScript guidance) and `omo:remove-ai-slops`. The diff has no untyped escape hatches, brittle prompt tests, deletion-only tests, or needless production parsing/normalization identified. It does violate the programming/behavioral-contract perspective through production/demo lifecycle divergence; the slop pass found the API tests insufficient to cover the real Worker command seam (MEDIUM below).

## CRITICAL

None.

## HIGH

1. **Production completion retries are not idempotent, unlike the shared demo/service contract.**  
   `worker/assignment-api.ts:108` rejects every non-create command when the request entity revision is older than the stored entity revision, before the operation reaches `EduTrackService.completeTakeHomeAssignment`. A successful completion increments the assignment revision, so a retry of the exact same completion request (the normal lost-response retry) receives `409`; it cannot use the service's explicit idempotent branch at `app/services/edu-track-service.ts:1061`. The demo/domain contract specifically treats that retry as successful and unchanged at `tests/t4-domain.test.mjs:39-42`. This is a lifecycle and demo/production-parity failure, and makes a safely retryable completion appear failed in production.

   Required correction: make the Worker recognize an already-completed assignment as a successful no-op with an authoritative patch/revision (while retaining stale-revision rejection for genuine competing writes), then cover the authenticated D1-backed retry path.

## MEDIUM

1. **The new API tests do not exercise any successful authenticated D1 mutation or its response patch.**  
   `tests/t4-api.test.mjs:12-47` only tests a static permission helper plus unauthenticated/cross-origin/retired-route paths. The successful create/update/complete and patch acknowledgement assertions in `tests/t4-remote-storage.test.mjs` use a mocked HTTP server, not `handleAssignmentRequest` with authorization and D1. Consequently they cannot expose the HIGH production retry defect or validate that `worker/assignment-api.ts:130-148` returns the correct authoritative assignment/activity patch. This is insufficient rather than deletion-only or tautological coverage.

   Required correction: add a narrow Worker/D1 integration test for create, update, complete, and repeated complete with a valid authorized request; assert response resource revision, patch, no duplicate activity/audit, and state preservation.

## LOW

None.

## Verified areas

- Ownership is derived from the source lesson/enrolment in `app/services/edu-track-service.ts:965-1011`; D1 repeats source/student/enrolment/staff checks at `worker/repositories/d1-edutrack-repository.ts:709-758`.
- The migration has composite source FKs, a one-assignment-per-lesson unique constraint, lifecycle/revision checks, and useful lookup indexes: `migrations/0007_t4_take_home_support.sql:6-43`.
- Mutation persistence batches the revision change, assignment row, activity rows, and audit statement at `worker/repositories/d1-edutrack-repository.ts:777-786`; the SQLite test verifies rollback when audit insertion fails at `tests/t4-integrity-sqlite.test.mjs:131-140`.
- Historical boundaries are enforced for completed assignments and completed/cancelled enrolments; T3 lesson/history tests remained in the green full suite.
- No unsafe `any`, `@ts-ignore`, or `@ts-expect-error` was found in T4 production code/tests. Boundary parsing in `worker/assignment-api.ts` is appropriate for untrusted HTTP input; the added domain validation is reused by service and D1 rather than duplicated independently.

## Validation evidence

- `npm test` (sequential): pass, 126 application tests and 17 rendered-HTML tests.
- Focused T4 suite: pass, 20 tests.
- `npm run typecheck`: pass.
- `npm run lint`: pass with 0 errors and 2 existing `worker-configuration.d.ts` warnings.
- `npm run build` (production): pass.
- `git diff --check`: pass.

No deployment, commit, migration application, or source modification was performed. This report is the only review artifact written.
