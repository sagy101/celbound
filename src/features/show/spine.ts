import { and, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { episodes, shows, watchStates } from "../../db/schema";
import { readUndoRevision } from "./undo-revision";
import { changeEpisode } from "./tracking";

// The Library and its conditional write must choose the same episode, including ties.
// Imported changedAt records the migration, so it cannot establish watch chronology.
export function spineTarget(showId: number | typeof shows.tmdbId, watched: boolean, today: string) {
  const { tmdbId, seasonNumber, episodeNumber } = episodes;
  const when = sql`case when ${watchStates.source} = 'manual' then julianday(${watchStates.changedAt}) end`;
  const order = watched
    ? [seasonNumber, episodeNumber, tmdbId]
    : [desc(when), desc(seasonNumber), desc(episodeNumber), desc(tmdbId)];
  return getDatabase()
    .select({ id: tmdbId })
    .from(episodes)
    .leftJoin(watchStates, eq(watchStates.episodeId, tmdbId))
    .where(
      and(
        eq(episodes.showId, showId),
        eq(episodes.active, true),
        gt(seasonNumber, 0),
        lte(episodes.airDate, today),
        watched
          ? or(isNull(watchStates.watched), eq(watchStates.watched, false))
          : eq(watchStates.watched, true),
      ),
    )
    .orderBy(...order)
    .limit(1);
}

export interface SpineVersion {
  addedAt: string;
  season: number;
  episode: number;
  changedAt: string | null;
  undoRevision?: string | undefined;
}

export function changeSpine(
  showId: number,
  episodeId: number,
  watched: boolean,
  expected: SpineVersion,
) {
  return getDatabase().transaction(
    (tx) => {
      const today = new Date().toISOString().slice(0, 10);
      // A correction can make the same episode eligible again before a delayed tap arrives.
      const target = tx
        .select({
          id: episodes.tmdbId,
          addedAt: shows.addedAt,
          season: episodes.seasonNumber,
          episode: episodes.episodeNumber,
          changedAt: watchStates.changedAt,
        })
        .from(episodes)
        .innerJoin(shows, eq(shows.tmdbId, episodes.showId))
        .leftJoin(watchStates, eq(watchStates.episodeId, episodes.tmdbId))
        .where(eq(episodes.tmdbId, spineTarget(showId, watched, today)))
        .get();
      if (
        target?.id !== episodeId ||
        target.addedAt !== expected.addedAt ||
        target.season !== expected.season ||
        target.episode !== expected.episode ||
        target.changedAt !== expected.changedAt ||
        readUndoRevision(showId) !== (expected.undoRevision ?? null)
      )
        return { conflict: true } as const;
      return changeEpisode(episodeId, watched, showId);
    },
    { behavior: "immediate" },
  );
}
