import { randomUUID } from "node:crypto";
import { eq, sql, type SQL } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { kv, type shows } from "../../db/schema";

const prefix = "watch.restored/";
export function undoRevisionKey(showId: number): string;
export function undoRevisionKey(showId: typeof shows.tmdbId): SQL<string>;
export function undoRevisionKey(showId: number | typeof shows.tmdbId) {
  return typeof showId === "number" ? prefix + String(showId) : sql<string>`${prefix} || ${showId}`;
}

export function readUndoRevision(showId: number): string | null {
  const row = getDatabase()
    .select({ value: kv.value })
    .from(kv)
    .where(eq(kv.key, undoRevisionKey(showId)))
    .get();
  return row?.value ?? null;
}

// Undo restores the original timestamps, including absent decisions. A separate
// revision invalidates earlier edits without rewriting the restored evidence.
export function advanceUndoRevision(showId: number) {
  const value = randomUUID();
  getDatabase()
    .insert(kv)
    .values({ key: undoRevisionKey(showId), value })
    .onConflictDoUpdate({ target: kv.key, set: { value } })
    .run();
}

export function forgetUndoRevision(showId: number) {
  getDatabase()
    .delete(kv)
    .where(eq(kv.key, undoRevisionKey(showId)))
    .run();
}
