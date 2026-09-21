// Generic SQLite integrity checks. `PRAGMA foreign_key_check` is a SQLite
// primitive, not an application concept — every consumer that runs the same
// `assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), [])`
// after a mutation can use this instead.
import assert from "node:assert/strict";

/** Returns the rows `PRAGMA foreign_key_check` reports — empty when the database has no foreign-key violations. */
export function foreignKeyViolations(database) {
  return database.prepare("PRAGMA foreign_key_check").all();
}

/** Asserts zero foreign-key violations, with a clear failure message including the offending rows. */
export function assertNoForeignKeyViolations(database, message = "expected zero foreign-key violations") {
  const violations = foreignKeyViolations(database);
  assert.deepEqual(violations, [], `${message}: ${JSON.stringify(violations)}`);
}
