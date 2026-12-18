import { expect, it } from "vitest";
import type { PlaybackSample } from "../../../lib/cinema";
import { coverage } from "../../../domain/playback/coverage";
import { observePlayback } from "./samples";
import fixture from "./fixture.webm?url";

function screen() {
  const video = document.createElement("video");
  const callbacks: VideoFrameRequestCallback[] = [];
  const samples: PlaybackSample[] = [];
  const controller = new AbortController();
  let paused = true;
  let advance = 0;
  Object.defineProperties(video, {
    paused: { get: () => paused },
    duration: { value: 20 },
    currentTime: { get: () => 2 + advance },
    played: {
      get: () => ({
        length: advance > 0 ? 1 : 0,
        start: () => 2,
        end: () => 2 + advance,
      }),
    },
  });
  video.requestVideoFrameCallback = (callback) => callbacks.push(callback);
  const record = observePlayback(video, (sample) => samples.push(sample), controller.signal);
  function fire(event: "playing" | "pause" | "seeking" | "seeked") {
    if (event === "playing") paused = false;
    if (event === "pause") paused = true;
    video.dispatchEvent(new Event(event));
  }
  function frame(mediaTime = 2) {
    // Even a cancelled callback can have been queued before the user acted.
    const callback = callbacks.shift();
    if (!callback) throw Error("No frame requested");
    const now = performance.now();
    callback(now, {
      presentationTime: now,
      expectedDisplayTime: now,
      presentedFrames: 1,
      width: 64,
      height: 36,
      mediaTime,
    });
  }
  return {
    fire,
    frame,
    record,
    progress(notify = true) {
      advance = 0.15;
      if (notify) video.dispatchEvent(new Event("timeupdate"));
    },
    events: () => samples.map((sample) => sample.event),
    stop() {
      controller.abort();
      record("stop");
    },
  };
}

it("drops all pending samples if playback fails before presenting a frame", () => {
  const player = screen();
  player.record("tracks");
  player.fire("playing");
  player.record("stall");
  player.stop();
  expect(player.events()).toEqual([]);
  player.frame();
  expect(player.events()).toEqual([]);
});

it.each(["pause", "seeking"] as const)("ignores a queued frame across %s", (event) => {
  const player = screen();
  player.fire("playing");
  player.fire(event);
  if (event === "seeking") player.fire("seeked");
  player.fire("playing");
  expect(player.events()).toEqual([]);
  player.frame();
  expect(player.events()).toEqual([]);
  player.record("tracks");
  player.progress();
  expect(player.events()).toEqual([]);
  player.frame();
  expect(player.events()).toEqual(["start", "tracks"]);
  player.fire("pause");
  player.fire("playing");
  player.stop();
  expect(player.events()).toEqual(["start", "tracks", "pause", "resume", "stop"]);
});

it("counts a short watch of a paused preview only after playback covers its timestamp", () => {
  const player = screen();
  player.frame();
  player.fire("playing");
  expect(player.events()).toEqual([]);
  player.progress();
  player.fire("pause");
  player.stop();
  expect(player.events()).toEqual(["start", "pause", "stop"]);
});

it("ignores an unrelated preview even if the media clock advances", () => {
  const player = screen();
  player.frame(0);
  player.fire("playing");
  player.progress();
  player.stop();
  expect(player.events()).toEqual([]);
});

it("uses only the latest pending track choice when it coincides with the first played range", () => {
  const player = screen();
  player.frame();
  player.record("tracks");
  player.fire("playing");
  player.progress(false);
  player.record("tracks");
  player.stop();
  expect(player.events()).toEqual(["start", "tracks", "stop"]);
});

it("keeps a real seek gap when resumed playback pauses past the watch threshold", async () => {
  const video = document.createElement("video");
  video.muted = true;
  document.body.append(video);
  const controller = new AbortController();
  const samples: PlaybackSample[] = [];
  observePlayback(video, (sample) => samples.push(sample), controller.signal);
  try {
    video.src = fixture;
    await expect.poll(() => video.readyState).toBeGreaterThanOrEqual(3);
    video.currentTime = 0.7;
    await video.play();
    await expect
      .poll(() => video.currentTime, { interval: 15, timeout: 2500 })
      .toBeGreaterThanOrEqual(1.4);
    video.pause();
    await expect.poll(() => samples.at(-1)?.event).toBe("pause");
    const first = video.currentTime;
    // The last frame of this 1 fps fixture starts at 3 s. Seeking beyond it
    // can leave Chromium at the end and cause Play to restart at zero.
    video.currentTime = 2.65;
    await video.play();
    await expect
      .poll(() => video.currentTime, { interval: 15, timeout: 2500 })
      .toBeGreaterThanOrEqual(3.63);
    video.pause();
    await expect
      .poll(() => samples.findLast((s) => s.event === "pause")?.position)
      .toBeGreaterThan(3.5);
    const last = samples.at(-1);
    if (!last) throw Error("Missing pause sample");
    expect(last.duration).toBe(4);
    expect(last.position).toBeGreaterThan(last.duration * 0.85);
    expect(coverage("ranges", [[0, 0.7]], last).completion).toBeNull();
    expect(last.intervals).toHaveLength(2);
    expect(last.intervals?.[0]?.[0]).toBeCloseTo(0.7, 1);
    expect(last.intervals?.[0]?.[1]).toBeCloseTo(first, 1);
    expect(last.intervals?.[1]?.[0]).toBeCloseTo(2.65, 1);
    expect(last.intervals?.[1]?.[1]).toBeCloseTo(last.position, 1);
  } finally {
    controller.abort();
    video.pause();
    video.remove();
  }
});
