import { mayImportWatch } from "../conflict";

interface Playback {
  completed: boolean | null;
  position: number;
  duration: number;
  playedAt: number;
}
type Outcome = "applied" | "inbox" | "ignored" | "belowThreshold";

export function completedPlay(
  marked: boolean | null,
  position: number | null,
  duration: number | null,
) {
  if (marked !== null) return marked;
  if (position === null || duration === null || duration <= 0) return null;
  return position / duration >= 0.9;
}

export function classifyPlay(
  play: Playback,
  episodeId: number | null,
  lastManualChange: number | null,
): Outcome {
  if (!completedPlay(play.completed, play.position, play.duration)) return "belowThreshold";
  if (episodeId === null) return "inbox";
  if (!mayImportWatch(lastManualChange)) return "ignored";
  return "applied";
}

export function reconcile(fetched: number, outcomes: readonly Outcome[]) {
  if (outcomes.length !== fetched)
    throw new Error(
      `Expected ${String(fetched)} import decisions, received ${String(outcomes.length)}`,
    );
  const counts = { applied: 0, inbox: 0, ignored: 0, belowThreshold: 0 };
  for (const outcome of outcomes) counts[outcome]++;
  return counts;
}
