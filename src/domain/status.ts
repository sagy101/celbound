import { isAiredRegular } from "./episode-order";

export type ManualStatus = "paused" | "dropped" | null;
export type ShowStatus =
  NonNullable<ManualStatus> | "plan" | "watching" | "caught-up" | "completed";
interface StatusContext {
  manualStatus: ManualStatus;
  ended: boolean;
}
interface StatusFacts extends StatusContext {
  episodes: { seasonNumber: number; airDate: string | null; watched: boolean }[];
}
export function deriveShowStatus(show: StatusFacts, today: string): ShowStatus {
  const aired = show.episodes.filter((episode) => isAiredRegular(episode, today));
  const watched = aired.filter((e) => e.watched).length;
  return statusFromCounts({
    manualStatus: show.manualStatus,
    ended: show.ended,
    total: aired.length,
    watched,
  });
}

export function statusFromCounts({
  manualStatus,
  ended,
  total,
  watched,
}: StatusContext & { total: number; watched: number }): ShowStatus {
  if (manualStatus !== null) return manualStatus;
  if (watched === 0) return "plan";
  if (watched < total) return "watching";
  return ended ? "completed" : "caught-up";
}
