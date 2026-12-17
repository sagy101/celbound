import type { LaunchTarget } from "../lib/cinema";
export const cinemaQueue = {
  showId: 3111,
  episodeId: 31111,
  season: 1,
  episode: 1,
  addedAt: "2020-01-01",
  intent: "queue",
  changedAt: null,
  undoRevision: null,
} satisfies LaunchTarget;
export const cinemaSelected = {
  ...cinemaQueue,
  intent: "episode",
  episodeId: 31112,
  episode: 2,
} satisfies LaunchTarget;
