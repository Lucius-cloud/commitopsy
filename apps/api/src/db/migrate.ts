import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool } from "pg";

// The same relative path from src/db and from the compiled dist/db.
const migrationsFolder = resolve(import.meta.dirname, "../../drizzle");

/** Applies pending migrations. Does nothing when the database is current. */
export const applyMigrations = (pool: Pool) =>
  migrate(drizzle(pool), { migrationsFolder });
