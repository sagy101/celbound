import type { PlaybackPreferences, PlaybackTarget, VideoCandidate } from "../../lib/cinema";

export interface TrackEvidence {
  audio: readonly string[];
  subtitles: readonly string[];
  lost?: Partial<Record<keyof PlaybackPreferences, readonly string[]>>;
}

export function trackStatus(
  evidence: TrackEvidence | undefined,
  kind: keyof PlaybackPreferences,
  preferences: PlaybackPreferences,
) {
  const wanted = preferences[kind];
  if (kind === "subtitles" && wanted === "off") return "off";
  if (!evidence || wanted === "original") return "unverified";
  if (evidence[kind].includes(wanted)) return "verified";
  return evidence.lost?.[kind]?.includes(wanted) ? "unavailable" : "unverified";
}

function key(target: PlaybackTarget, file: VideoCandidate) {
  const { showId, episodeId, addedAt, season, episode } = target;
  return JSON.stringify([
    showId,
    episodeId,
    addedAt,
    season,
    episode,
    file.hash,
    file.fileIndex,
    file.bytes,
  ]);
}

// One connection only. Never retain playback URLs, provider links or release names.
export function rememberTracks(signal: AbortSignal) {
  const observed = new Map<string, TrackEvidence>();
  signal.addEventListener(
    "abort",
    () => {
      observed.clear();
    },
    { once: true },
  );
  return {
    read(target: PlaybackTarget, file: VideoCandidate) {
      return observed.get(key(target, file));
    },
    record(target: PlaybackTarget, file: VideoCandidate, evidence: TrackEvidence) {
      if (signal.aborted || file.bytes === null) return;
      const id = key(target, file);
      observed.delete(id);
      observed.set(id, evidence);
      const oldest = observed.keys().next();
      if (observed.size > 24 && !oldest.done) observed.delete(oldest.value);
    },
  };
}
