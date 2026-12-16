import { recordDetails } from "../research/providers.server";
import { interval, record } from "../research/store.server";
import { recordReaction } from "../discover/measurement/record-reaction";
import { animeTvIds, isVerifiedAnime, requireAnime } from "../../integrations/idmap/client";
import { eq, inArray } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { episodes, shows } from "../../db/schema";
import {
  downloadShow,
  getTVDetails,
  searchTV,
  seriesTrailer,
} from "../../integrations/tmdb/client";
import { getShow, requireShow } from "./library";
import { forgetUndoRevision } from "./undo-revision";
import { forgetFinishVote, readFinishVote } from "./finish-votes";
import { rememberDrop } from "./watch-provenance";
import { markRange } from "./tracking";
import { recordCatalogChange } from "./record-catalog-change";
import type { LibraryShow, SearchHit, WatchRange } from "./types";

export { getShow, listLibrary } from "./library";
export {
  setEpisodeWatched,
  setSeasonWatched,
  markUpTo,
  setManualStatus,
  restoreWatchStates,
} from "./tracking";

export async function searchTMDB(query: string): Promise<SearchHit[]> {
  const response = await searchTV(query);
  const anime = await animeTvIds();
  const results = response.results.filter((hit) => anime.has(hit.id));
  const ids = getDatabase()
    .select({ id: shows.tmdbId })
    .from(shows)
    .where(
      inArray(
        shows.tmdbId,
        results.map((show) => show.id),
      ),
    )
    .all();
  const tracked = new Set(ids.map((row) => row.id));
  return results.map((show) => ({
    tmdbId: show.id,
    name: show.name,
    firstAirDate: show.first_air_date,
    posterPath: show.poster_path,
    inLibrary: tracked.has(show.id),
  }));
}

export async function trackedTrailer(tmdbId: number) {
  requireShow(tmdbId);
  return seriesTrailer(await getTVDetails(tmdbId, "videos")) ?? null;
}

export async function previewSeasons(tmdbId: number) {
  await requireAnime(tmdbId);
  const show = await getTVDetails(tmdbId);
  return show.seasons
    .filter((s) => s.season_number > 0)
    .sort((a, b) => a.season_number - b.season_number)
    .map((s) => ({ seasonNumber: s.season_number, episodeCount: s.episode_count }));
}

type Metadata = Awaited<ReturnType<typeof downloadShow>>;
function storeEpisodes(metadata: Metadata) {
  const db = getDatabase();
  for (const row of metadata.episodes) {
    const values = { ...row, active: true };
    const changed = db
      .insert(episodes)
      .values(values)
      .onConflictDoUpdate({
        target: episodes.tmdbId,
        set: values,
        setWhere: eq(episodes.showId, metadata.show.tmdbId),
      })
      .run();
    if (!changed.changes) throw new Error("TMDB episode already belongs to a different show.");
  }
}
export async function addShow(
  tmdbId: number,
  watchedUpTo: WatchRange = { kind: "nothing" },
  onInserted?: () => void,
  origin: "direct" | "search" | { animeId: number } = "direct",
): Promise<LibraryShow> {
  const existing = getShow(tmdbId);
  if (existing) return existing;
  const expected = interval("library");
  const providers = interval("providers");
  await requireAnime(tmdbId);
  const metadata = await downloadShow(tmdbId);
  return getDatabase().transaction(
    (tx) => {
      const now = new Date().toISOString();
      const inserted = tx
        .insert(shows)
        .values({ ...metadata.show, addedAt: now, lastActivityAt: now, refreshedAt: now })
        .onConflictDoNothing()
        .run();
      if (inserted.changes) {
        // Another search can withdraw the TV match while seasons download.
        if (!isVerifiedAnime(tmdbId))
          throw new Error("The anime catalog has changed. Reload and try again.");
        storeEpisodes(metadata);
        record(
          "library",
          () => ({
            kind: "actions",
            action: "add",
            tmdbId,
            addedAt: now,
            progress: watchedUpTo.kind,
            source: typeof origin === "string" ? origin : "discover",
            animeId: typeof origin === "string" ? null : origin.animeId,
          }),
          expected,
        );
        if (watchedUpTo.kind !== "nothing") markRange(tmdbId, watchedUpTo, false, expected);
        onInserted?.();
        recordDetails(metadata, "add", providers);
        recordReaction(tmdbId, { kind: "added", at: Date.parse(now) }, expected);
      }
      return requireShow(tmdbId);
    },
    { behavior: "immediate" },
  );
}

// addShow is idempotent. Only the winning transaction may print an Add receipt.
export async function addWithReceipt(
  tmdbId: number,
  range?: WatchRange,
  onInserted?: () => void,
  animeId?: number,
) {
  let inserted = false;
  const show = await addShow(
    tmdbId,
    range,
    () => {
      onInserted?.();
      inserted = true;
    },
    animeId === undefined ? "search" : { animeId },
  );
  return { inserted, name: show.name };
}

export async function refreshShow(
  tmdbId: number,
  checkOwnership?: () => void,
): Promise<LibraryShow> {
  const previous = requireShow(tmdbId);
  const expected = interval("library");
  const providers = interval("providers");
  const metadata = await downloadShow(tmdbId);
  return getDatabase().transaction(
    (tx) => {
      checkOwnership?.();
      // A slow response must not resurrect a removed show or overwrite a newer refresh.
      const current = requireShow(tmdbId);
      if (current.addedAt !== previous.addedAt || current.refreshedAt !== previous.refreshedAt)
        return current;
      tx.update(shows)
        .set({ ...metadata.show, refreshedAt: new Date().toISOString() })
        .where(eq(shows.tmdbId, tmdbId))
        .run();
      tx.update(episodes).set({ active: false }).where(eq(episodes.showId, tmdbId)).run();
      storeEpisodes(metadata);
      const refreshed = requireShow(tmdbId);
      recordCatalogChange(current, refreshed, expected);
      recordDetails(metadata, "refresh", providers);
      return refreshed;
    },
    { behavior: "immediate" },
  );
}

export function removeShow(tmdbId: number) {
  getDatabase().transaction((tx) => {
    const at = Date.now();
    const deleted = tx
      .delete(shows)
      .where(eq(shows.tmdbId, tmdbId))
      .returning({ addedAt: shows.addedAt, manualStatus: shows.manualStatus })
      .get();
    if (deleted) {
      record("library", () => ({
        kind: "actions",
        action: "remove",
        tmdbId,
        ...deleted,
        priorVote: readFinishVote(tmdbId),
      }));
      recordReaction(tmdbId, { kind: "removed", at });
    }
    rememberDrop(tmdbId, null);
    forgetFinishVote(tmdbId);
    forgetUndoRevision(tmdbId);
  });
}
