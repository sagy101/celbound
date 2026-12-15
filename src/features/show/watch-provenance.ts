import { singleMarker } from "./single-mark";
import { finishVotes } from "./finish-votes";
import { eq, like } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";

const single = "watch.single/";
const drop = "watch.drop/";

// A revision is unique across gestures. Restoring a row on Undo restores its identity too.
// No title, episode or watch payload is needed to distinguish a single tap from a range.
export function rememberSingle(revision: string, at: number) {
  getDatabase()
    .insert(kv)
    .values({ key: single + revision, value: singleMarker(revision, at) })
    .run();
}

// A season mark or initial range can land exactly on a measurement deadline.
// Keep its clock adjustment separate so it never establishes a single tap.
export function rememberBulkAdvance(revision: string, at: number) {
  const advance = Date.parse(revision) - at;
  if (advance === 0) return;
  getDatabase()
    .insert(kv)
    .values({ key: "watch.advance/" + revision, value: String(advance) })
    .run();
}

export function rememberDrop(showId: number, revision: string | null) {
  const key = drop + String(showId);
  const db = getDatabase();
  if (!revision) db.delete(kv).where(eq(kv.key, key)).run();
  else
    db.insert(kv)
      .values({ key, value: revision })
      .onConflictDoUpdate({ target: kv.key, set: { value: revision } })
      .run();
}

export function watchProvenance() {
  const db = getDatabase();
  const singles = db
    .select({ key: kv.key })
    .from(kv)
    .where(like(kv.key, single + "%"))
    .all();
  const drops = db
    .select()
    .from(kv)
    .where(like(kv.key, drop + "%"))
    .all();
  return {
    votes: finishVotes(),
    singles: new Set(singles.map((row) => row.key.slice(single.length))),
    drops: new Map(drops.map((row) => [Number(row.key.slice(drop.length)), row.value])),
  };
}
