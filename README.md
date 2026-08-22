# EduTrack Student Journey

A calm, responsive teacher workspace prototype for managing the complete
student journey from screening through curriculum delivery, reviews, reports,
and parent preview. It runs on [vinext](https://github.com/cloudflare/vinext),
with optional Cloudflare D1 and Drizzle support retained for future persistence.

## Prerequisites

- Node.js `>=22.13.0`

## Quick Start

```bash
npm install
npm run dev
npm run build
```

This prototype does not use `wrangler.jsonc`.

## Architecture

The application is layered so that no UI code depends on a storage technology:

```
UI (app/components, app/*/page.tsx routes)
  → Domain services (app/services/edu-track-service.ts — invariants, idempotency)
    → Repository (app/data/repository.ts — lookups return null when missing)
      → StorageAdapter (app/data/storage.ts)
```

- **Routing** — real file-system routes (`/dashboard`, `/students/[studentId]`,
  `/students/[studentId]/enrolments/[enrolmentId]/lessons/[lessonId]`,
  `/reports/[reportVersionId]`, `/parent/report/[token]`, …). Refresh,
  Back/Forward, and deep links all work; there is no `useState` view switch.
- **Domain model** — relational entities (`app/lib/domain/types.ts`): students,
  guardians, staff, versioned assessment/rubric/curriculum definitions and
  versions, enrolments, lesson sessions with planned-activity snapshots,
  assessment sessions pinning exact content versions, immutable report
  versions, report shares, parent decisions, and structured activity records.
- **Versioning** — historical records reference exact published versions;
  creating Rubric v2 / Curriculum v2 never mutates results or enrolments
  pinned to v1. Report versions are frozen snapshots; corrections supersede.
- **Persistence path** — the active adapter is `LocalSnapshotStorageAdapter`
  (memory-speed reads, whole-database JSON snapshot write-through) chosen for
  this milestone because the current hosting environment cannot bind D1. The
  production target is Cloudflare D1: implement `StorageAdapter` against D1 +
  Drizzle (`db/schema.ts`, `drizzle.config.ts` already scaffolded) and swap it
  in `app/hooks/edu-track.tsx` — no UI or service changes required.

## Included Surface

- dashboard, student list, Student 360, screening workflow, curriculum, lessons,
  reviews, reports, communication, administration, and parent preview
- responsive layouts for desktop, tablet, and phone widths
- hidden-by-default left navigation drawer with keyboard and scrim controls
- Singapore timezone setting with local device persistence
- four synthetic demo students and typed lesson, screening, review, and report records
- edit site code under `app/`
- `.openai/hosting.json` declares optional Sites D1 and R2 bindings
- `vite.config.ts` simulates declared bindings for local development
- `db/schema.ts` starts intentionally empty
- `examples/d1/` contains an optional D1 example surface
- `drizzle.config.ts` supports local migration generation when needed

## Workspace Auth Headers

Signed-in visitors receive both `oai-authenticated-user-id` and `oai-authenticated-user-email`. Private Sites require every visitor to sign in; public Sites may also have anonymous visitors, for whom neither header is present.

The user ID is stable for the same user on the same Site and different across Sites. Email and name are intended for display or contact purposes.

SIWC-authenticated workspace sites may also receive
`oai-authenticated-user-full-name` when the user's SIWC profile has a non-empty
`name` claim. The full-name value is percent-encoded UTF-8 and is accompanied by
`oai-authenticated-user-full-name-encoding: percent-encoded-utf-8`.

Treat the full name as optional and fall back to email when it is absent:

```tsx
import { headers } from "next/headers";

export default async function Home() {
  const requestHeaders = await headers();
  const userId = requestHeaders.get("oai-authenticated-user-id");
  const email = requestHeaders.get("oai-authenticated-user-email");
  const encodedFullName = requestHeaders.get("oai-authenticated-user-full-name");
  const fullName =
    encodedFullName &&
    requestHeaders.get("oai-authenticated-user-full-name-encoding") ===
      "percent-encoded-utf-8"
      ? decodeURIComponent(encodedFullName)
      : null;

  const displayName = fullName ?? email;
  // ...
}
```

## Optional Dispatch-Owned ChatGPT Sign-In

Import the ready-to-use helpers from `app/chatgpt-auth.ts` when the site needs
optional or required ChatGPT sign-in:

- Use `getChatGPTUser()` for optional signed-in UI.
- Use `requireChatGPTUser(returnTo)` for server-rendered pages that should send
  anonymous visitors through Sign in with ChatGPT.
- Use `chatGPTSignInPath(returnTo)` and `chatGPTSignOutPath(returnTo)` for
  browser links or actions.
- Pass a same-origin relative `returnTo` path for the destination after sign-in
  or sign-out. The helper validates and safely encodes it.
- Mark protected pages with `export const dynamic = "force-dynamic"` because
  they depend on per-request identity headers.

Dispatch owns `/signin-with-chatgpt`, `/signout-with-chatgpt`, `/callback`, the
OAuth cookies, and identity header injection. Do not implement app routes for
those reserved paths. Routes that do not import and call the helper remain
anonymous-compatible.

SIWC establishes identity only; it does not prove workspace membership. Use the
Sites hosting platform's access policy controls for workspace-wide restrictions,
or enforce explicit server-side membership or allowlist checks.

Use SIWC for account pages, user-specific dashboards, saved records, and write
actions tied to the current ChatGPT user. Leave public content anonymous.

## Useful Commands

- `npm run dev`: start local development
- `npm run build`: verify the vinext build output
- `npm test`: build the site and verify its rendered workspace contract
- `npm run db:generate`: generate Drizzle migrations after schema changes

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
