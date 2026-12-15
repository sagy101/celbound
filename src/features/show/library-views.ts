import { remakeLabels } from "./remake-labels";
import { createHash } from "node:crypto";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { undoRevisionKey } from "./undo-revision";
import { spineTarget } from "./spine";
import { getDatabase } from "../../db/client";
import { episodes, kv, shows, watchStates } from "../../db/schema";
import { statusFromCounts } from "../../domain/status";

const identity = {
  tmdbId: shows.tmdbId,
  name: shows.name,
  originalName: shows.originalName,
  posterPath: shows.posterPath,
  firstAirDate: shows.firstAirDate,
};
const activityOrder = [desc(shows.lastActivityAt), shows.tmdbId];

export function listSearchTitles() {
  return getDatabase()
    .select(identity)
    .from(shows)
    .orderBy(...activityOrder)
    .all();
}
export type SearchTitle = ReturnType<typeof listSearchTitles>[number];

export function listLibraryCards() {
  const today = new Date().toISOString().slice(0, 10);
  const watch = alias(episodes, "watch");
  const unwatch = alias(episodes, "unwatch");
  const watchState = alias(watchStates, "watch_state_target");
  const unwatchState = alias(watchStates, "unwatch_state_target");
  // Keep the episode predicates in the join so an empty show still has a card.
  const rows = getDatabase()
    .select({
      ...identity,
      watch: { id: watch.tmdbId, season: watch.seasonNumber, episode: watch.episodeNumber },
      unwatch: { id: unwatch.tmdbId, season: unwatch.seasonNumber, episode: unwatch.episodeNumber },
      addedAt: shows.addedAt,
      undoRevision: kv.value,
      watchChanged: watchState.changedAt,
      unwatchChanged: unwatchState.changedAt,
      lastActivityAt: shows.lastActivityAt,
      manualStatus: shows.manualStatus,
      tmdbStatus: shows.tmdbStatus,
      total: sql<number>`count(*) filter (where ${episodes.airDate} <= ${today})`,
      watched: sql<number>`count(*) filter (where ${episodes.airDate} <= ${today} and ${watchStates.watched} = 1)`,
      nextAir: sql<
        string | null
      >`min(${episodes.airDate}) filter (where ${episodes.airDate} > ${today})`,
    })
    .from(shows)
    .leftJoin(kv, eq(kv.key, undoRevisionKey(shows.tmdbId)))
    .leftJoin(watch, eq(watch.tmdbId, spineTarget(shows.tmdbId, true, today)))
    .leftJoin(unwatch, eq(unwatch.tmdbId, spineTarget(shows.tmdbId, false, today)))
    .leftJoin(watchState, eq(watchState.episodeId, watch.tmdbId))
    .leftJoin(unwatchState, eq(unwatchState.episodeId, unwatch.tmdbId))
    .leftJoin(
      episodes,
      and(
        eq(shows.tmdbId, episodes.showId),
        eq(episodes.active, true),
        gt(episodes.seasonNumber, 0),
      ),
    )
    .leftJoin(watchStates, eq(episodes.tmdbId, watchStates.episodeId))
    .groupBy(shows.tmdbId)
    .orderBy(...activityOrder)
    .all();

  const label = remakeLabels(rows);
  return rows.map(
    ({
      total,
      watched,
      nextAir,
      manualStatus,
      tmdbStatus,
      watch,
      unwatch,
      addedAt,
      undoRevision,
      watchChanged,
      unwatchChanged,
      firstAirDate,
      ...show
    }) => {
      const displayName = label({ name: show.name, firstAirDate });
      const version = undoRevision === null ? { addedAt } : { addedAt, undoRevision };
      const ended = tmdbStatus === "Ended" || tmdbStatus === "Canceled";
      return {
        show: {
          ...show,
          ...(displayName !== show.name && { displayName }),
          status: statusFromCounts({ manualStatus, ended, total, watched }),
        },
        spine: {
          watch: watch && { ...watch, version: { ...version, changedAt: watchChanged } },
          unwatch: unwatch && { ...unwatch, version: { ...version, changedAt: unwatchChanged } },
        },
        facts: { total, watched, nextAir, progress: total === 0 ? 0 : watched / total },
      };
    },
  );
}
type Card = ReturnType<typeof listLibraryCards>[number];
type Target = NonNullable<Card["spine"]["watch"]>;
// Older shelves can still render, but cannot authorize a write.
export type SpineTarget = Omit<Target, "version"> & { version?: Target["version"] };
export type LibraryEntry = Omit<Card, "spine"> & {
  spine?: { watch: SpineTarget | null; unwatch: SpineTarget | null };
};

// Include the precise Watch and Unwatch targets. Activity dates and progress
// alone can stay identical when two episodes exchange their watch state.
export function librarySnapshot(previous?: string) {
  const cards = listLibraryCards();
  const revision = createHash("sha256").update(JSON.stringify(cards)).digest("hex");
  return revision === previous ? null : { revision, cards };
}
