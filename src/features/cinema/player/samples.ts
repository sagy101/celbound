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

// A low-frame-rate clip can pause before its second frame. Count a preview
// only when the browser confirms that playback covered that exact frame.
function playedFrame(video: HTMLVideoElement, time: number | undefined) {
  if (time === undefined || video.seeking) return false;
  const { played } = video;
  for (let i = 0; i < played.length; i++) {
    if (played.start(i) <= time && time < played.end(i)) return true;
  }
  return false;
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
  let frame: number | undefined;
  let pending: number | undefined;

  function cancelFrame() {
    if (pending !== undefined) video.cancelVideoFrameCallback(pending);
    pending = undefined;
  }
  function confirmStart() {
    if (started || !playing || !playedFrame(video, frame)) return;
    cancelFrame();
    started = true;
    sample(video, "start", send);
    if (pendingTracks) sample(video, "tracks", send);
  }
  function waitForFrame() {
    if (started || signal.aborted || !("requestVideoFrameCallback" in video)) return;
    const id = video.requestVideoFrameCallback((_, metadata) => {
      if (id !== pending || signal.aborted) return;
      pending = undefined;
      // The preceding frame may just have entered the played range.
      confirmStart();
      frame = metadata.mediaTime;
      confirmStart();
      waitForFrame();
    });
    pending = id;
  }
  function resetFrame() {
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
    confirmStart();
    if (started) sample(video, event, send);
  }
  video.addEventListener(
    "playing",
    () => {
      if (!playing && started) sample(video, "resume", send);
      playing = true;
      lastSave = performance.now();
      confirmStart();
    },
    { signal },
  );
  video.addEventListener(
    "timeupdate",
    () => {
      confirmStart();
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
      if (!video.ended) record("pause");
      playing = false;
      resetFrame();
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
