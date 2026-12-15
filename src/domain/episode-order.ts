interface EpisodePosition {
  seasonNumber: number;
  episodeNumber: number;
  tmdbId: number;
}

interface EpisodeDate {
  seasonNumber: number;
  airDate: string | null;
}

// Match the Library spine's Watch query, including duplicate episode numbers.
export function inStoryOrder(a: EpisodePosition, b: EpisodePosition) {
  return (
    a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber || a.tmdbId - b.tmdbId
  );
}

export function isAiredRegular(episode: EpisodeDate, today: string) {
  return episode.seasonNumber > 0 && episode.airDate !== null && episode.airDate <= today;
}

export function isReadyEpisode(episode: EpisodeDate & { watched: boolean }, today: string) {
  return !episode.watched && isAiredRegular(episode, today);
}
