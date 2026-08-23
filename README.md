# EduTrack Student Journey

A calm, responsive teacher workspace prototype for managing the complete
student journey from screening through curriculum delivery, reviews, reports,
and parent preview. It runs on [vinext](https://github.com/cloudflare/vinext)
and deploys to Cloudflare Workers.

## Prerequisites

- Node.js `>=22.13.0`

## Quick Start

```bash
npm install
npm run dev
npm run build
```

`wrangler.jsonc` is the canonical Cloudflare Workers deployment configuration.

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
  (memory-speed reads, whole-database JSON snapshot write-through). D1 and R2
  are not configured yet; a future `StorageAdapter` implementation can use
  Drizzle without changing the UI or domain service.

## Included Surface

- dashboard, student list, Student 360, screening workflow, curriculum, lessons,
  reviews, reports, communication, administration, and parent preview
- responsive layouts for desktop, tablet, and phone widths
- hidden-by-default left navigation drawer with keyboard and scrim controls
- Singapore timezone setting with local device persistence
- four synthetic demo students and typed lesson, screening, review, and report records
- edit site code under `app/`
- `wrangler.jsonc` declares the Worker entry, asset binding, observability, and
  `edu.zeren.app` custom domain
- `db/schema.ts` starts intentionally empty until persistence is approved
- `examples/d1/` contains an optional D1 example surface
- `drizzle.config.ts` supports local migration generation when needed

## Runtime boundaries

This milestone is an anonymous-compatible synthetic demo. Authentication,
server-side authorization, D1 persistence, and R2 assets are intentionally not
configured. The Worker exposes the existing route tree while the repository
and service layers keep the domain logic ready for a future persistent adapter.

## Useful Commands

- `npm run dev`: start local development
- `npm run build`: verify the vinext build output
- `npm test`: build the site and verify its rendered workspace contract
- `npm run db:generate`: generate Drizzle migrations after schema changes

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
