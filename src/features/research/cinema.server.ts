import type {
  Completion,
  EvidenceMode,
  PlaybackPreferences,
  PlaybackSample,
  PlaybackTarget,
} from "../../lib/cinema";
import { cinemaEvent } from "./cinema-event";
import { record } from "./store.server";

// Only accepted player actions from a launch in the current consent period.
// Never copy the session, media, cut identifier or cumulative played ranges.
export function recordCinema(
  period: string | null,
  target: PlaybackTarget,
  sample: PlaybackSample,
  details: {
    mode: EvidenceMode;
    completion?: Completion | null;
    rewatch: boolean;
    tracks?: PlaybackPreferences;
  },
) {
  if (!period || (sample.event === "checkpoint" && !details.completion)) return;
  record(
    "cinema",
    () =>
      cinemaEvent.parse({
        kind: "cinema",
        tmdbId: target.showId,
        episodeId: target.episodeId,
        event: sample.event,
        position: sample.position,
        duration: sample.duration,
        mode: details.mode,
        completion: details.completion ?? null,
        rewatch: details.rewatch,
        ...(sample.event === "tracks" && { tracks: details.tracks }),
      }),
    period,
  );
}
