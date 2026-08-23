# Code quality review — owner-managed access control

**Reviewed commit:** `79a58896d72693c769186f89a86e493b5e53bb3d` (`feat: add owner-managed user access`)

**Scope reviewed:** exact commit diff (14 files, 405 additions / 24 deletions), plus the existing authentication, route, D1, build, and test paths at that commit. Read-only review; no application source was changed or deployed.

**Verdict:** `BLOCK` — `REQUEST_CHANGES`

## Findings

### CRITICAL

None.

### HIGH

1. **The D1 allowlist is never enforced for the application routes.**
   - Evidence: `/Users/javk/projects/tuition360/app/lib/auth/owner.ts:5-13` only recognizes the one hard-coded owner. The sole call to `requireOwner` is `/Users/javk/projects/tuition360/app/administration/page.tsx:7`; a repository-wide exact-commit search found no allowlist lookup outside `/Users/javk/projects/tuition360/app/api/admin/users/route.ts:43-111`. In contrast, `/Users/javk/projects/tuition360/app/dashboard/page.tsx:7-14` has no authentication/authorization guard, and the rendered-route test verifies that `/dashboard` returns 200 without authenticated-user headers at `/Users/javk/projects/tuition360/tests/rendered-html.test.mjs:27-41`.
   - Impact: adding or revoking an email changes a table that no operational route reads. Unauthenticated/non-allowlisted users can still reach the dashboard and all analogous client-rendered staff routes; revocation has no access-control effect.
   - Required fix: introduce a server-side, fail-closed access guard at the staff-route boundary (while preserving the intended public parent-share exception), and have it check active normalized email access in D1. Use it on every protected page/API route, not merely the administration page.

2. **No inspected deployment or runtime path applies the new D1 migration, so the first owner API request can fail against a bound but uninitialized database.**
   - Evidence: `/Users/javk/projects/tuition360/drizzle/0000_massive_vulture.sql:1-10` creates the required table, but `/Users/javk/projects/tuition360/package.json:8-15` has only `db:generate`; its build/test path never executes a D1 migration. `/Users/javk/projects/tuition360/db/index.ts:5-12` obtains the binding and `/Users/javk/projects/tuition360/app/api/admin/users/route.ts:43-45,61-68,82-89,107-111` immediately queries/inserts `user_access`. The test worker context at `/Users/javk/projects/tuition360/tests/rendered-html.test.mjs:9-16` provides only `ASSETS`, and no test invokes `/api/admin/users`.
   - Impact: binding `DB` in `/Users/javk/projects/tuition360/.openai/hosting.json:3` does not, in this repository, create `user_access`; an uninitialized production D1 database produces SQL errors and an unusable owner-management feature. This must be resolved by a verified host migration mechanism or an explicit, authorized migration step before publishing.
   - Required fix: add/verify the actual D1 migration-application workflow for this hosting target, run it against the intended database before release, and prove the API works with the real binding. Do not claim the generated SQL artifact itself was applied.

### MEDIUM

1. **The changed tests prove only the `/administration` page redirect; they do not lock the feature’s authorization or persistence contract.**
   - Evidence: `/Users/javk/projects/tuition360/tests/rendered-html.test.mjs:135-148` exercises an owner/non-owner page render only. It does not call `GET`, `POST`, or `DELETE /api/admin/users`, does not check a revoked user is denied, and does not provide a D1 binding/migrated table.
   - Impact: the green 31-test suite gives false confidence for the release-critical route and migration path. This is not a deletion-only or tautological test, but it is insufficient and implementation-adjacent to the new feature.
   - Required fix: add behavior-level integration coverage using a migrated D1 test database/fake with the real route boundary: owner succeeds; non-owner and missing identity receive denial; add/revoke alters the authorization result; malformed input is rejected.

### LOW

None.

## Verification performed

- `git show`, exact commit tree/diff, and direct source reads: completed.
- `npm test`: **PASS** — vinext build plus 19 domain/timezone and 12 rendered-route tests (31 total). This does not cover the new D1-backed API.
- `npm run lint`: **FAIL** with 13 errors in unchanged files (for example `app/components/DashboardView.tsx`, `LessonView.tsx`, `ScreeningView.tsx`, and existing data/service files). No new changed-file lint error was identified from this output, but the repository does not currently have a green lint gate.
- `git diff --check <parent> <commit>`: **PASS**.
- Deployment/D1 migration execution: **not evidenced**; no deployment was attempted.

## Required skill-perspective check

Ran: `omo:programming` (including TypeScript guidance) and `omo:remove-ai-slops`.

- `programming`: violated by the missing server-side authorization boundary and by tests that do not cover observable authorization outcomes. No new `any`, non-null assertion, or prompt-test issue was found in the reviewed diff.
- `remove-ai-slops`: no deletion-only test, tautological test, or needless parsing/normalization was found. The email parsing in the API is legitimate boundary handling. The feature does contain unnecessary *effective* production complexity: D1 schema/UI/API management has no consumer in the application authorization path; the resulting dead-end access list is covered by the HIGH finding.

## Blockers before approval

1. Enforce the active D1 allowlist at every protected server route/API boundary, with revocation taking effect immediately and the public parent-share flow explicitly isolated.
2. Prove the target D1 database receives `0000_massive_vulture.sql` before the API is used, then exercise the owner API against that binding.
