import { disputedNumbers } from "../streaming/viewing-target";
import { tmdbImageUrl } from "../../integrations/tmdb/image";
import { inStoryOrder, isReadyEpisode } from "../../domain/episode-order";
import type { EpisodePrint, ReadyEpisode, Stock } from "../../ui/episodes";
import type { LibraryShow, LibraryEpisode } from "../show/types";
import type { EpisodeRevision } from "../show/episode-revision";

type Episode = Pick<
  LibraryEpisode,
  | "tmdbId"
  | "seasonNumber"
  | "episodeNumber"
  | "name"
  | "airDate"
  | "stillPath"
  | "watched"
  | "changedAt"
>;
type Series = Pick<LibraryShow, "tmdbId" | "name" | "backdropPath" | "status" | "addedAt"> & {
  episodes: Episode[];
};
interface Airing {
  show: Series;
  episode: Episode;
  date: string;
}
export interface QueueEntry {
  ambiguous?: true;
  expected: EpisodeRevision & { showId: number };
  current: ReadyEpisode;
  next: ReadyEpisode | null;
}
const stocks: readonly Stock[] = ["pulp", "pink", "canary", "cyan"];
const dateLabel = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function print({ episode, show, date }: Airing): EpisodePrint {
  const art = episode.stillPath ?? show.backdropPath;
  return {
    id: String(episode.tmdbId),
    show: show.name,
    showHref: "/show/" + String(show.tmdbId),
    title: episode.name,
    season: episode.seasonNumber,
    episode: episode.episodeNumber,
    stock: stocks[show.tmdbId % stocks.length] ?? "pulp",
    ...(episode.stillPath && show.backdropPath && show.backdropPath !== episode.stillPath
      ? { backdropUrl: tmdbImageUrl("w780", show.backdropPath) }
      : {}),
    stillUrl: art ? tmdbImageUrl("w780", art) : null,
    airDate: dateLabel.format(new Date(date)),
  };
}

function card(item: Airing, ready: number, previous?: Airing): ReadyEpisode {
  const season = item.show.episodes.filter((e) => e.seasonNumber === item.episode.seasonNumber);
  const watched =
    season.filter((e) => e.watched).length +
    Number(previous?.episode.seasonNumber === item.episode.seasonNumber);
  return { ...print(item), watched, total: season.length, ready };
}

// Keep shows in activity order. Send just the current and next card for
// each show so a tick can advance immediately.
export function makeFeed(
  shows: readonly Series[],
  today: string,
  lastVisit: string | null,
  revisions?: ReadonlyMap<number, string>,
) {
  const end = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const upcoming: Airing[] = [];
  const arrivals: Airing[] = [];
  const queue: QueueEntry[] = [];
  for (const show of shows) {
    if (show.status === "dropped") continue;
    const ready: Airing[] = [];
    for (const episode of show.episodes) {
      const date = episode.airDate;
      if (!date) continue;
      if (isReadyEpisode(episode, today)) {
        const item = { episode, show, date };
        if (lastVisit && date > lastVisit) arrivals.push(item);
        if (show.status === "watching") ready.push(item);
      } else if (episode.seasonNumber > 0 && date > today && date <= end) {
        upcoming.push({ episode, show, date });
      }
    }
    const [first, next] = ready.sort((a, b) => inStoryOrder(a.episode, b.episode));
    if (first) {
      const undoRevision = revisions?.get(show.tmdbId);
      queue.push({
        ...(disputedNumbers(show, first.episode.seasonNumber).has(first.episode.episodeNumber)
          ? { ambiguous: true as const }
          : {}),
        expected: {
          showId: show.tmdbId,
          addedAt: show.addedAt,
          season: first.episode.seasonNumber,
          episode: first.episode.episodeNumber,
          changedAt: first.episode.changedAt,
          ...(undoRevision === undefined ? {} : { undoRevision }),
        },
        current: card(first, ready.length),
        next: next ? card(next, ready.length - 1, first) : null,
      });
    }
  }
  return {
    queue,
    empty: shows.length === 0,
    upcoming: upcoming.sort((a, b) => a.date.localeCompare(b.date)).map(print),
    arrivals: arrivals.sort((a, b) => b.date.localeCompare(a.date)).map(print),
  };
}
