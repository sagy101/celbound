import { mkdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readEnv } from "../lib/env.ts";
import * as schema from "./schema.ts";

export function openDatabase(
  dataDir: string,
  migrationsFolder = join(import.meta.dirname, "migrations"),
) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const sqlite = new Database(join(dataDir, "tracktv.sqlite"));
  try {
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder });
    return db;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

// Nitro boots the database before listen. Start's route bundle imports a separate
// copy of this module in the same process and must reuse that migrated connection.
const processState: typeof globalThis & { tracktvDatabase?: ReturnType<typeof openDatabase> } =
  globalThis;

export function getDatabase() {
  return (processState.tracktvDatabase ??= openDatabase(readEnv().DATA_DIR));
}
