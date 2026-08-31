import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const tuition360Snapshots = sqliteTable("tuition360_snapshots", {
  snapshotId: text("snapshot_id").primaryKey(),
  revision: integer("revision").notNull(),
  payload: text("payload").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});
