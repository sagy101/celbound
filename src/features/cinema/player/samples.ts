import { mergePlayed } from "../../../domain/playback/coverage";
import type { PlaybackSample } from "../../../lib/cinema";

function intervals(ranges: TimeRanges, duration: number) {
  const played: [number, number][] = [];
  for (let i = 0; i < ranges.length; i++) {
    const from = ranges.start(i);
    const to = ranges.end(i);
    if (from >= 0 && from < to && to <= duration) played.push([from, to]);
  }
  return mergePlayed(played);
}

export function sample(
  video: Pick<HTMLVideoElement, "duration" | "currentTime" | "played">,
  event: PlaybackSample["event"],
  send: (sample: PlaybackSample) => void,
) {
  const { duration, currentTime: position } = video;
  if (!(Number.isFinite(duration) && duration > 0 && position >= 0 && position <= duration)) return;
  send({ event, position, duration, intervals: intervals(video.played, duration) });
}

export function observePlayback(
  video: HTMLVideoElement,
  send: (sample: PlaybackSample) => void,
  signal: AbortSignal,
) {
  let started = false;
  let pendingTracks = false;
  let playing = false;
  let lastSave = 0;
  function record(event: PlaybackSample["event"]) {
    if (started) sample(video, event, send);
    else if (event === "tracks") pendingTracks = true;
  }
  video.addEventListener(
    "playing",
    () => {
      if (!playing) sample(video, started ? "resume" : "start", send);
      started = true;
      if (pendingTracks) {
        pendingTracks = false;
        record("tracks");
      }
      playing = true;
      lastSave = performance.now();
    },
    { signal },
  );
  video.addEventListener(
    "timeupdate",
    () => {
      if (playing && performance.now() - lastSave >= 15000) {
        record("checkpoint");
        lastSave = performance.now();
      }
    },
    { signal },
  );
  video.addEventListener(
    "pause",
    () => {
      playing = false;
      if (!video.ended) record("pause");
    },
    { signal },
  );
  video.addEventListener(
    "seeked",
    () => {
      record("seek");
    },
    { signal },
  );
  function suspend() {
    record("checkpoint");
    video.pause();
  }
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) suspend();
    },
    { signal },
  );
  window.addEventListener("pagehide", suspend, { signal });
  return record;
}
