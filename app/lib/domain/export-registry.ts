/**
 * F3 — single source of truth for export-resource metadata (permission,
 * display label, description). Before this module, the resource list was
 * duplicated: `worker/export-api.ts`'s `EXPORTS` table carried
 * `permission` inline per resource for server-side authorization, and
 * `app/components/ExportDataPanel.tsx` carried its own `EXPORTS` array with
 * the *same* permission strings plus the client-facing label/description —
 * two hand-maintained lists that had to be kept in lockstep by hand (and the
 * client list had already silently drifted: it omitted `curriculumContent`,
 * the round-trip-only projection, with no annotation saying that was
 * deliberate). This module is now the one place a new export resource's
 * permission, label, and description are declared; `worker/export-api.ts`
 * reads `permission` from here for authorization, and
 * `ExportDataPanel.tsx` reads `label`/`description`/`permission` from here
 * for display — so the two can no longer drift out of sync.
 *
 * Deliberately lives in `app/lib/domain/`, not `app/lib/data-exchange/`:
 * it names Tuition360 domain resources (students, curriculum, enrolments,
 * ...) and is exactly the kind of dataset-specific metadata the generic
 * data-exchange core (`app/lib/data-exchange/core.ts`) documents itself as
 * never containing. Headers and row-projection functions stay in
 * `worker/export-api.ts`: they read from `EduTrackDatabase`, a server-only
 * type that must not leak into the client bundle this module is also
 * imported by.
 */

export type ExportResourceId = "students" | "curriculum" | "curriculumContent" | "enrolments" | "lessons" | "reviews" | "reports";

export interface ExportResourceMetadata {
  readonly permission: string;
  readonly label: string;
  readonly description: string;
  /**
   * Whether the in-app "Export data" panel offers this resource as a
   * button. `curriculumContent` also happens to be the exact shape
   * `/api/import/curriculum` accepts, which is what proves the two stay in
   * lockstep (see docs/implementation/DATA_EXCHANGE_BOUNDARY.md) — but it
   * is also the only way for a centre to export full lesson-level content
   * (objectives, planned activities) rather than just the version/lesson-count
   * summary "Curriculum catalogue" gives, so it is offered in the panel too.
   */
  readonly showInPanel: boolean;
}

/** Declaration order also drives the export panel's row order. */
export const EXPORT_RESOURCE_ORDER: readonly ExportResourceId[] = [
  "students",
  "curriculum",
  "curriculumContent",
  "enrolments",
  "lessons",
  "reviews",
  "reports",
];

export const EXPORT_RESOURCE_METADATA: Readonly<Record<ExportResourceId, ExportResourceMetadata>> = {
  students: {
    permission: "students.read",
    label: "Students & guardians",
    description: "Roster, contact details, and primary guardian.",
    showInPanel: true,
  },
  curriculum: {
    permission: "curricula.read",
    label: "Curriculum catalogue",
    description: "Definitions, versions, and lesson counts.",
    showInPanel: true,
  },
  curriculumContent: {
    permission: "curricula.read",
    label: "Curriculum content (lesson-level)",
    description: "Full lesson objectives and activities, in the same format /api/import/curriculum accepts.",
    showInPanel: true,
  },
  enrolments: {
    permission: "enrolments.read",
    label: "Enrolments",
    description: "Every student enrolment and its status.",
    showInPanel: true,
  },
  lessons: {
    permission: "lessons.read",
    label: "Lesson delivery history",
    description: "Delivered and scheduled lesson sessions.",
    showInPanel: true,
  },
  reviews: {
    permission: "reviews.read",
    label: "Reviews",
    description: "Mid/final review status and outcomes.",
    showInPanel: true,
  },
  reports: {
    permission: "reports.read",
    label: "Reports (metadata)",
    description: "Report versions — no share links or tokens.",
    showInPanel: true,
  },
};

/** The resources shown in the in-app export panel, in declaration order. */
export function exportResourcesForPanel(): ReadonlyArray<{ readonly resource: ExportResourceId } & ExportResourceMetadata> {
  return EXPORT_RESOURCE_ORDER
    .map((resource) => ({ resource, ...EXPORT_RESOURCE_METADATA[resource] }))
    .filter((entry) => entry.showInPanel);
}
