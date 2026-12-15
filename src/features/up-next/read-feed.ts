import { eq } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { kv, shows } from "../../db/schema";
import { listLibrary } from "../show/library";
import { undoRevisionKey } from "../show/undo-revision";
import { makeFeed } from "./feed";

export function readHomeFeed(today: string, previous: string | null) {
  // An Undo must not supply a fresh revision for a card read before it.
  return getDatabase().transaction((tx) => {
    const library = listLibrary();
    const revisions = tx
      .select({ showId: shows.tmdbId, revision: kv.value })
      .from(shows)
      .innerJoin(kv, eq(kv.key, undoRevisionKey(shows.tmdbId)))
      .all();
    const byShow = new Map(revisions.map(({ showId, revision }) => [showId, revision]));
    return makeFeed(library, today, previous, byShow);
  });
}
