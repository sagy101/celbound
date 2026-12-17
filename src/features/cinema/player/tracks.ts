import { chooseTracks } from "../../../domain/playback/tracks";
import type { PlaybackPreferences } from "../../../lib/cinema";
import type { TrackEvidence } from "../track-evidence";

interface AudioTrack {
  enabled: boolean;
  language: string;
}

type TrackVideo = HTMLVideoElement & { audioTracks?: ArrayLike<AudioTrack> & EventTarget };

function mediaTracks(video: TrackVideo, wanted: PlaybackPreferences, defaultAudio: number) {
  const spoken = Array.from(video.audioTracks ?? []);
  const captions = Array.from(video.textTracks).filter(
    (track) => track.kind === "captions" || track.kind === "subtitles",
  );
  const choices = chooseTracks(
    wanted,
    spoken.map((track) => track.language),
    captions.map((track) => track.language),
  );
  const audio = choices.audio.find((option) => option.value === choices.selected.audio);
  const selectedAudio = audio?.value === "original" ? defaultAudio : audio?.index;
  if (selectedAudio !== undefined && spoken[selectedAudio]) {
    spoken.forEach((track, index) => {
      track.enabled = index === selectedAudio;
    });
  }
  const selectedSubtitle = choices.subtitles.find(
    (option) => option.value === choices.selected.subtitles,
  );
  captions.forEach((track, index) => {
    track.mode = index === selectedSubtitle?.index ? "showing" : "disabled";
  });
  return choices;
}

export type TrackChoices = ReturnType<typeof mediaTracks>;

function languages(options: TrackChoices["audio"]) {
  return options.filter((option) => option.index >= 0).map((option) => option.value);
}

function evidence(choices: TrackChoices, previous?: TrackEvidence, removed = false): TrackEvidence {
  const current = { audio: languages(choices.audio), subtitles: languages(choices.subtitles) };
  const lost: NonNullable<TrackEvidence["lost"]> = {};
  for (const kind of ["audio", "subtitles"] as const) {
    // Several languages can disappear before the first removal event is delivered.
    const dropped = removed ? previous?.[kind] : undefined;
    const missing = [...(previous?.lost?.[kind] ?? []), ...(dropped ?? [])].filter(
      (tag) => !current[kind].includes(tag),
    );
    if (missing.length) lost[kind] = missing;
  }
  return lost.audio || lost.subtitles ? { ...current, lost } : current;
}

export function bindTracks(
  video: TrackVideo,
  preferences: PlaybackPreferences,
  signal: AbortSignal,
  update: (tracks: TrackChoices) => void,
  lost: () => void,
  onEvidence?: (tracks: TrackEvidence) => void,
) {
  const defaultAudio = Array.from(video.audioTracks ?? []).findIndex((track) => track.enabled);
  let wanted = preferences;
  let active = mediaTracks(video, wanted, defaultAudio);
  update(active);
  let observed = evidence(active);
  onEvidence?.(observed);
  function select(next: PlaybackPreferences) {
    wanted = next;
    active = mediaTracks(video, wanted, defaultAudio);
    update(active);
    return active.selected;
  }
  function refresh(event: Event) {
    const previous = active.selected;
    const selected = select(wanted);
    // A missing API or a language never listed by this browser proves no loss.
    const removed = event.type === "removetrack" && !video.paused && !video.ended;
    observed = evidence(active, observed, removed);
    onEvidence?.(observed);
    if (
      event.type === "removetrack" &&
      (selected.audio !== previous.audio || selected.subtitles !== previous.subtitles)
    )
      lost();
  }
  for (const tracks of [video.audioTracks, video.textTracks]) {
    tracks?.addEventListener("addtrack", refresh, { signal });
    tracks?.addEventListener("removetrack", refresh, { signal });
  }
  return { prompt: active.prompt, select };
}
