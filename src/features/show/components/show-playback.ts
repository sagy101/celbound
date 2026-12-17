import { isAiredRegular } from "../../../domain/episode-order";
import { episodePlay } from "../../cinema/controls/EpisodePlay";
import { useCinema } from "../../cinema/context";
import { disputedNumbers } from "../../streaming/viewing-target";
import type { LibraryEpisode, LibraryShow } from "../types";

export function useShowPlayback(show: LibraryShow, today: string, pending: boolean) {
  const cinema = useCinema();
  if (cinema?.status !== "connected" || show.status === "paused" || show.status === "dropped")
    return;

  // Only the next and the visible season need a numbering check.
  return (season: number) => {
    const ambiguous = disputedNumbers(show, season);
    return (row: LibraryEpisode, pinSeason?: () => void) => {
      if (!isAiredRegular(row, today)) return null;
      if (ambiguous.has(row.episodeNumber)) return null;
      return episodePlay(
        cinema,
        {
          showId: show.tmdbId,
          addedAt: show.addedAt,
          episodeId: row.tmdbId,
          season,
          episode: row.episodeNumber,
          intent: !pinSeason && show.status === "watching" ? "queue" : "episode",
        },
        pending,
        { replay: row.watched, ...(pinSeason && { pinSeason }) },
      );
    };
  };
}
