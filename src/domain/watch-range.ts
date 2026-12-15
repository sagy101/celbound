export type WatchRange =
  | { kind: "nothing" }
  | { kind: "aired" }
  | { kind: "episode"; seasonNumber: number; episodeNumber: number };

interface EpisodePosition {
  seasonNumber: number;
  episodeNumber: number;
  airDate: string | null;
}

export function inWatchRange(episode: EpisodePosition, range: WatchRange, today: string) {
  if (episode.seasonNumber === 0 || range.kind === "nothing") return false;
  if (range.kind === "aired") return episode.airDate !== null && episode.airDate <= today;
  return (
    episode.seasonNumber < range.seasonNumber ||
    (episode.seasonNumber === range.seasonNumber && episode.episodeNumber <= range.episodeNumber)
  );
}
