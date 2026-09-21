// Generic temporary-SQLite-database infrastructure. Knows nothing about any
// application's schema: the caller supplies the migration files to apply
// (as an ordered list of absolute file URLs/paths) and, optionally, extra
// bootstrap SQL (e.g. a test-only shim table) to run after them.
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

/** Applies one migration file's SQL inside its own transaction, rolling back on failure. */
export async function applyMigrationFile(database, migrationFilePath) {
  const sql = await readFile(migrationFilePath, "utf8");
  database.exec("BEGIN");
  try {
    database.exec(sql);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Creates a fresh SQLite database (in-memory by default) and applies the
 * given migration files, in order, each in its own transaction.
 *
 * @param {object} options
 * @param {string | URL} options.migrationsDir - Base directory each entry in `migrationFiles` resolves against.
 * @param {readonly string[]} options.migrationFiles - Migration filenames, in application order.
 * @param {string} [options.location] - node:sqlite location; defaults to an in-memory database.
 * @param {readonly string[]} [options.bootstrapSql] - Extra SQL statements to run after migrations (e.g. a test-only shim table).
 */
export async function createTestDatabase({ migrationsDir, migrationFiles, location = ":memory:", bootstrapSql = [] }) {
  const database = new DatabaseSync(location);
  database.exec("PRAGMA foreign_keys = ON");
  for (const filename of migrationFiles) {
    await applyMigrationFile(database, new URL(filename, migrationsDir));
  }
  for (const sql of bootstrapSql) database.exec(sql);
  return database;
}
