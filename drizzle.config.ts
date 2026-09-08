import { defineConfig } from "drizzle-kit";

// db/schema.ts is a reference model only and has drifted from migrations/*.sql
// (missing field-length checks, some composite indexes, and all trigger-based
// invariants, which Drizzle can't express). Never run `drizzle-kit push`
// against a real database — it would drop constraints the migrations added.
// The migrations directory is the only source of truth for the live schema.
export default defineConfig({
  out: "./drizzle",
  schema: "./db/schema.ts",
  dialect: "sqlite",
});
