PRAGMA foreign_keys = ON;

CREATE TABLE tuition360_staff_identities (
  identity_user_id TEXT PRIMARY KEY NOT NULL,
  staff_id TEXT NOT NULL REFERENCES tuition360_staff_users(id) ON DELETE CASCADE,
  linked_at TEXT NOT NULL
);

CREATE UNIQUE INDEX tuition360_staff_identities_staff_uq
  ON tuition360_staff_identities(staff_id);
