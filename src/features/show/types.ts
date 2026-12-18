import type { Completion } from "../../lib/cinema";
import type { shows, episodes, watchStates } from "../../db/schema";
import type { ShowStatus } from "../../domain/status";
export type { WatchRange } from "../../domain/watch-range";

export type LibraryEpisode = Omit<typeof episodes.$inferSelect, "active"> & {
  watched: boolean;
  source: (typeof watchStates.$inferSelect)["source"] | Completion | null;
  changedAt: string | null;
};
export type LibraryShow = typeof shows.$inferSelect & {
  status: ShowStatus;
  episodes: LibraryEpisode[];
};
export type SearchHit = Pick<LibraryShow, "tmdbId" | "name" | "firstAirDate" | "posterPath"> & {
  inLibrary: boolean;
};

export type FinishChoice = "up" | "down" | null;
export interface FinishVote {
  choice: FinishChoice;
  revision: number;
}
export interface VoteResult {
  vote: FinishVote;
  conflict: boolean;
}
