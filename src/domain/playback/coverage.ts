import type { Completion, EvidenceMode, PlaybackSample } from "../../lib/cinema";

type Interval = [number, number];

export const maxPlayedIntervals = 256;

export function mergePlayed(played: readonly Interval[]) {
  const merged: Interval[] = [];
  for (const [start, end] of played.toSorted(([a], [b]) => a - b)) {
    const previous = merged.at(-1);
    if (previous && start <= previous[1]) previous[1] = Math.max(end, previous[1]);
    else merged.push([start, end]);
  }
  // Never fill a gap to meet the storage bound. Discard the shortest fragments first.
  if (merged.length <= maxPlayedIntervals) return merged;
  return merged
    .sort(([a, b], [c, d]) => d - c - (b - a))
    .slice(0, maxPlayedIntervals)
    .sort(([a], [b]) => a - b);
}

interface Coverage {
  intervals: Interval[];
  completion: Completion | null;
}

// The server binds mode at launch. Missing played ranges never enable estimates.
export function coverage(mode: EvidenceMode, prior: Interval[], sample: PlaybackSample): Coverage {
  const terminal = sample.event === "pause" || sample.event === "stop" || sample.event === "end";
  const threshold = sample.duration * 0.85;
  if (mode === "position")
    return {
      intervals: prior,
      completion: terminal && sample.position >= threshold ? "estimated" : null,
    };
  if (!terminal && sample.event !== "checkpoint") return { intervals: prior, completion: null };
  const intervals = mergePlayed([...prior, ...(sample.intervals ?? [])]);
  const seconds = intervals.reduce((total, [start, end]) => total + (end - start), 0);
  return { intervals, completion: seconds >= threshold ? "measured" : null };
}
