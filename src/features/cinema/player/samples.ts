import { mergePlayed } from "../../../domain/playback/coverage";
import type { PlaybackSample } from "../../../lib/cinema";

function intervals(ranges: TimeRanges, duration: number, start = 0, end = duration) {
  const played: [number, number][] = [];
  for (let i = 0; i < ranges.length; i++) {
    const from = ranges.start(i);
    const to = ranges.end(i);
    if (from >= 0 && from < to && to <= duration && from < end && to > start)
      played.push([Math.max(start, from), Math.min(end, to)]);
  }
  return mergePlayed(played);
}

export function sample(
  video: Pick<HTMLVideoElement, "duration" | "currentTime" | "played">,
  event: PlaybackSample["event"],
  send: (sample: PlaybackSample) => void,
  presented?: [number, number][],
) {
  const { duration, currentTime: position } = video;
  if (!(Number.isFinite(duration) && duration > 0 && position >= 0 && position <= duration)) return;
  send({ event, position, duration, intervals: presented ?? intervals(video.played, duration) });
}

// Allow the last picture to remain on screen for one second (our 1 fps
// clips). A running audio clock alone cannot extend the visible stretch.
const frameHold = 1;

function frameCoverage(video: HTMLVideoElement) {
  let saved: [number, number][] = [];
  let stretch: [number, number] | undefined;
  let boundary = 0;
  let position = 0;

  function snapshot() {
    if (!stretch) return saved;
    // On a rewind, played can already cover everything ahead of the cursor.
    const [from, to] = stretch;
    if (position <= from) return saved;
    const current = intervals(video.played, video.duration, from, Math.min(position, to));
    return mergePlayed([...saved, ...current]);
  }
  function finish() {
    saved = snapshot();
    stretch = undefined;
  }
  function reset() {
    finish();
    boundary = video.currentTime;
  }
  function confirm(time: number | undefined) {
    if (video.seeking) return false;
    position = video.currentTime;
    if (time === undefined) return false;
    const { played } = video;
    for (let i = 0; i < played.length; i++) {
      const start = played.start(i);
      if (!(start <= time && time < played.end(i))) continue;
      const from = Math.max(start, boundary);
      if (time + frameHold <= from) return false;
      if (stretch && stretch[0] <= time && time <= stretch[1]) {
        stretch[1] = Math.max(stretch[1], time + frameHold);
      } else {
        finish();
        // A seek or resume can start between frames. Never backfill a longer gap
        // from the browser's cumulative played ranges.
        stretch = [time - from <= frameHold ? from : time, time + frameHold];
      }
      return true;
    }
    return false;
  }
  return { confirm, snapshot, reset };
}

export function observePlayback(
  video: HTMLVideoElement,
  send: (sample: PlaybackSample) => void,
  signal: AbortSignal,
) {
  const coverage = frameCoverage(video);
  let started = false;
  let pendingTracks = false;
  let playing = false;
  let lastSave = 0;
  let frame: number | undefined;
  let pending: number | undefined;

  function cancelFrame() {
    if (pending !== undefined) video.cancelVideoFrameCallback(pending);
    pending = undefined;
  }
  function emit(event: PlaybackSample["event"]) {
    sample(video, event, send, coverage.snapshot());
  }
  function confirmFrame() {
    if (!playing || !coverage.confirm(frame)) return;
    frame = undefined;
    if (started) return;
    started = true;
    emit("start");
    if (pendingTracks) emit("tracks");
  }
  function waitForFrame() {
    if (signal.aborted || !("requestVideoFrameCallback" in video)) return;
    const id = video.requestVideoFrameCallback((_, metadata) => {
      if (id !== pending || signal.aborted) return;
      pending = undefined;
      // The preceding frame may just have entered the played range.
      confirmFrame();
      frame = metadata.mediaTime;
      confirmFrame();
      waitForFrame();
    });
    pending = id;
  }
  function resetFrame() {
    coverage.reset();
    cancelFrame();
    frame = undefined;
    waitForFrame();
  }
  waitForFrame();
  signal.addEventListener("abort", cancelFrame, { once: true });
  video.addEventListener("seeking", resetFrame, { signal });

  function record(event: PlaybackSample["event"]) {
    if (!started && event === "tracks") {
      pendingTracks = true;
      return;
    }
    confirmFrame();
    if (started) emit(event);
  }
  video.addEventListener(
    "playing",
    () => {
      if (!playing && started) emit("resume");
      playing = true;
      lastSave = performance.now();
      confirmFrame();
    },
    { signal },
  );
  video.addEventListener(
    "timeupdate",
    () => {
      confirmFrame();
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
      if (video.ended) confirmFrame();
      else record("pause");
      playing = false;
      resetFrame();
    },
    { signal },
  );
  video.addEventListener(
    "seeked",
    () => {
      coverage.reset();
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
