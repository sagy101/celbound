import { and, between, desc, eq, isNull, ne, or } from "drizzle-orm";
import { getDatabase } from "../../db/client";
import { episodes, shows, watchStates } from "../../db/schema";
import { addDays, calendarWindow, type CalendarShow } from "./dates";

export function listAirings(day: string) {
  // Include both edges of every week anchored in these three months.
  const { start, end } = calendarWindow(day);
  const rows = getDatabase()
    .select({
      showId: shows.tmdbId,
      showName: shows.name,
      tmdbId: episodes.tmdbId,
      name: episodes.name,
      seasonNumber: episodes.seasonNumber,
      episodeNumber: episodes.episodeNumber,
      airDate: episodes.airDate,
      watched: watchStates.watched,
    })
    .from(episodes)
    .innerJoin(shows, eq(shows.tmdbId, episodes.showId))
    .leftJoin(watchStates, eq(episodes.tmdbId, watchStates.episodeId))
    .where(
      and(
        eq(episodes.active, true),
        between(episodes.airDate, addDays(start, -6), addDays(end, 6)),
        or(isNull(shows.manualStatus), ne(shows.manualStatus, "dropped")),
      ),
    )
    .orderBy(
      desc(shows.lastActivityAt),
      shows.tmdbId,
      episodes.seasonNumber,
      episodes.episodeNumber,
    )
    .all();
  const series = new Map<number, CalendarShow>();
  for (const { showId, showName, watched, ...episode } of rows) {
    const show = series.get(showId) ?? { tmdbId: showId, name: showName, episodes: [] };
    show.episodes.push({ ...episode, watched: watched ?? false });
    series.set(showId, show);
  }
  return [...series.values()];
}
