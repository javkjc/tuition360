/**
 * Bridges the reusable-auth identity (`authorization.actor.id`, owned by
 * `@zeren/reusable-auth`'s own `users` table) to the Tuition360 domain's
 * `tuition360_staff_users.id`. The two ID spaces are independent — nothing
 * in `@zeren/reusable-auth` knows about Tuition360's schema — so every
 * identity that needs to act as a staff member must have an explicit row
 * in `tuition360_staff_identities`.
 */
export class StaffIdentityNotLinkedError extends Error {
  readonly name = "StaffIdentityNotLinkedError";
  readonly identityUserId: string;

  constructor(identityUserId: string) {
    super(`No Tuition360 staff record is linked to identity ${identityUserId}`);
    this.identityUserId = identityUserId;
  }
}

type StaffIdentityRow = Readonly<{ readonly staff_id: string }>;

/**
 * Resolves the authenticated identity to its linked `tuition360_staff_users.id`.
 * Throws `StaffIdentityNotLinkedError` rather than letting an unresolved
 * identity reach a domain write and fail on an opaque FK constraint.
 */
export async function resolveStaffId(database: D1Database, identityUserId: string): Promise<string> {
  const row = await database
    .prepare("SELECT staff_id FROM tuition360_staff_identities WHERE identity_user_id = ?")
    .bind(identityUserId)
    .first<StaffIdentityRow>();
  if (!row) throw new StaffIdentityNotLinkedError(identityUserId);
  return row.staff_id;
}
