# Source review

- `app/lib/auth/constants.ts:1-8` defines the sole owner as `demo.owner@example.invalid`; comparison trims and lowercases the platform email before exact equality.
- `app/lib/auth/owner.ts:5-14` gates the page/API helper on that predicate. The page redirects a signed-in non-owner to `/dashboard`; the API helper returns no owner for unauthorized callers.
- `app/administration/page.tsx:4-8` is dynamic and calls `requireOwner("/administration")` before rendering the administration client.
- `app/api/admin/users/route.ts:38-46,57-113` separately authorizes GET/POST/DELETE, seeds the owner row, validates email syntax, upserts active rows, and refuses owner deletion.
- `app/chatgpt-auth.ts:21-49` derives identity only from `oai-authenticated-user-id` and `oai-authenticated-user-email` request headers and delegates sign-in to the routed Sites auth paths.
- `db/schema.ts:4-15` and `drizzle/0000_massive_vulture.sql:1-10` define the D1 `user_access` table and seed the owner.

Gaps found:

1. `user_access` is referenced by the admin CRUD route and panel only. `app/chatgpt-auth.ts` and the other application routes do not read the allowlist or require a listed active user. Therefore adding/revoking a user does not, in this commit, enforce application-wide provisioning/access despite the panel copy in `app/components/UserAccessPanel.tsx:90`.
2. No tests cover `/api/admin/users` success or denial, malformed payloads, owner self-removal, persistence, reactivation, or revoked/unlisted access. The rendered test only covers the page route with synthetic auth headers (`tests/rendered-html.test.mjs:127-149`).
3. Authenticated owner UI and authenticated non-owner live routes could not be run: the available browser session was signed out, and the live Sites auth gate returned 401. Owner CRUD scenarios also require a live authenticated session plus D1 state.
