import { and, desc, eq, exists, gt, isNull, lte, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { getDatabase } from "../../db/client";
import { episodes, shows, watchStates } from "../../db/schema";

// A single local read for the opening page. Keep episode names and artwork out of the preview.
export function nextAiring(today: string) {
  const db = getDatabase();
  const seen = alias(episodes, "seen");
  const history = db
    .select({ id: seen.tmdbId })
    .from(seen)
    .innerJoin(watchStates, eq(watchStates.episodeId, seen.tmdbId))
    .where(
      and(
        eq(seen.showId, shows.tmdbId),
        eq(seen.active, true),
        gt(seen.seasonNumber, 0),
        lte(seen.airDate, today),
        eq(watchStates.watched, true),
      ),
    );
  const airing = db
    .select({
      title: shows.name,
      season: episodes.seasonNumber,
      episode: episodes.episodeNumber,
      date: episodes.airDate,
    })
    .from(episodes)
    .innerJoin(shows, eq(shows.tmdbId, episodes.showId))
    .leftJoin(watchStates, eq(watchStates.episodeId, episodes.tmdbId))
    .where(
      and(
        gt(episodes.airDate, today),
        eq(episodes.active, true),
        gt(episodes.seasonNumber, 0),
        isNull(shows.manualStatus),
        or(isNull(watchStates.watched), eq(watchStates.watched, false)),
        exists(history),
      ),
    )
    .orderBy(
      episodes.airDate,
      desc(shows.lastActivityAt),
      shows.tmdbId,
      episodes.seasonNumber,
      episodes.episodeNumber,
    )
    .limit(1)
    .get();
  return airing?.date ? { ...airing, date: airing.date } : null;
}
