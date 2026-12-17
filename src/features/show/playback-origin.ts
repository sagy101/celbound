import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv, watchStates } from "../../db/schema";
import type { Completion } from "../../lib/cinema";

// RC3 reads the original local-watch row and can reverse its receipt.
// The revision is unique to this mark and survives restoration by Undo.
const prefix = "watch.playback/";
export const playbackOrigin = z.enum(["measured", "estimated"]);
export const playbackJoin = eq(kv.key, sql`${prefix} || ${watchStates.changedAt}`);

export function rememberPlayback(revision: string, origin: Completion) {
  getDatabase()
    .insert(kv)
    .values({ key: prefix + revision, value: origin })
    .run();
}

export function hasPlayback(revisions: string[]) {
  if (!revisions.length) return false;
  return !!getDatabase()
    .select({ key: kv.key })
    .from(kv)
    .where(
      sql`${kv.key} IN (SELECT ${prefix} || value FROM json_each(${JSON.stringify(revisions)}))`,
    )
    .get();
}
