import type { AuthenticatedAppUser } from "@zeren/reusable-auth/auth";

/**
 * What a caller may see/write at the repository layer, independent of the
 * coarse role-permission check (`students.read`, etc.) already performed by
 * `authorizeTuition360Request`. Permission answers "can this role touch this
 * resource type at all"; scope answers "which rows."
 */
export type Tuition360AccessScope =
  | Readonly<{ readonly kind: "full" }>
  | Readonly<{ readonly kind: "teacher"; readonly staffId: string }>;

/** Unrestricted centre-wide visibility. Used for CENTRE_ADMIN/SUPER_ADMIN and for
 * paths (like the guardian parent-report token flow) that have their own,
 * independent access model and don't need per-request row scoping. */
export const FULL_ACCESS_SCOPE: Tuition360AccessScope = { kind: "full" };

const FULL_VISIBILITY_ROLES = new Set(["CENTRE_ADMIN", "SUPER_ADMIN"]);

/**
 * CENTRE_ADMIN keeps full-centre visibility. Every other role (currently just
 * TEACHER) is scoped to the students they are the assigned teacher for, plus
 * anything transitively belonging to those students. SUPER_ADMIN is treated
 * as full-visibility too, consistent with it being the reusable-auth system
 * role that this application does not otherwise restrict.
 */
export function resolveAccessScope(actor: AuthenticatedAppUser, staffId: string): Tuition360AccessScope {
  return actor.roles.some((role) => FULL_VISIBILITY_ROLES.has(role))
    ? FULL_ACCESS_SCOPE
    : { kind: "teacher", staffId };
}
