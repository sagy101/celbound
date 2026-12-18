import { inStoryOrder, isAiredRegular, isReadyEpisode } from "../../domain/episode-order";
import type { LibraryEpisode, LibraryShow } from "../show/types";

export interface ViewingTarget {
  title: string;
  addedAt: string;
  episode: { id: number; season: number; episode: number; name: string } | null;
  ambiguous?: true;
  watched?: true;
  inactive?: true;
  upcoming: string | null;
  completed: boolean;
}

export function viewingTarget(
  show: LibraryShow | null,
  today: string,
  season?: number,
  episodeId?: number,
): ViewingTarget | null {
  if (!show) return null;
  let selected: LibraryEpisode | undefined;
  let upcoming: string | null = null;
  for (const row of show.episodes) {
    if (season !== undefined && row.seasonNumber !== season) continue;
    const date = row.airDate;
    if (row.seasonNumber > 0 && date && date > today && (!upcoming || date < upcoming))
      upcoming = date;

    // A deliberate rewatch is valid. Never redirect an unavailable choice to a different episode.
    const eligible =
      episodeId === undefined
        ? isReadyEpisode(row, today)
        : row.tmdbId === episodeId && isAiredRegular(row, today);
    if (eligible && (!selected || inStoryOrder(row, selected) < 0)) selected = row;
  }
  return {
    title: show.name,
    addedAt: show.addedAt,
    completed: show.status === "completed",
    ...(show.manualStatus ? { inactive: true } : {}),
    ...(selected?.watched ? { watched: true } : {}),
    ...(selected && disputedNumbers(show, selected.seasonNumber).has(selected.episodeNumber)
      ? { ambiguous: true }
      : {}),
    episode: selected
      ? {
          id: selected.tmdbId,
          season: selected.seasonNumber,
          episode: selected.episodeNumber,
          name: selected.name,
        }
      : null,
    upcoming,
  };
}

// A search cannot distinguish two active episodes at the same position.
export function disputedNumbers(
  show: { episodes: readonly Pick<LibraryEpisode, "seasonNumber" | "episodeNumber">[] },
  season: number,
) {
  const numbers = new Set<number>();
  const ambiguous = new Set<number>();
  for (const { seasonNumber, episodeNumber } of show.episodes) {
    if (seasonNumber !== season) continue;
    if (numbers.has(episodeNumber)) ambiguous.add(episodeNumber);
    numbers.add(episodeNumber);
  }
  return ambiguous;
}

export function episodeOptions(show: LibraryShow, today: string, season: number) {
  const ambiguous = disputedNumbers(show, season);
  return show.episodes
    .filter(
      (e) =>
        e.seasonNumber === season && !ambiguous.has(e.episodeNumber) && isAiredRegular(e, today),
    )
    .sort(inStoryOrder)
    .map((e) => ({ id: e.tmdbId, number: e.episodeNumber, name: e.name, addedAt: show.addedAt }));
}
