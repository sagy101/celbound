import { expect, it } from "vitest";
import type { PlaybackSample } from "../../../lib/cinema";
import { coverage } from "../../../domain/playback/coverage";
import { observePlayback } from "./samples";

function player(duration = 100) {
  const video = document.createElement("video");
  const events: PlaybackSample[] = [];
  const controller = new AbortController();
  let callback: VideoFrameRequestCallback | undefined;
  let position = 0;
  let ranges: [number, number][] = [];
  video.requestVideoFrameCallback = (next) => {
    callback = next;
    return 1;
  };
  video.cancelVideoFrameCallback = () => {
    callback = undefined;
  };
  Object.defineProperties(video, {
    duration: { value: duration },
    currentTime: { get: () => position },
    played: {
      get: () => ({
        length: ranges.length,
        start: (i: number) => ranges[i]?.[0],
        end: (i: number) => ranges[i]?.[1],
      }),
    },
  });
  const record = observePlayback(video, (event) => events.push(event), controller.signal);
  const fire = (name: string) => video.dispatchEvent(new Event(name));
  function advance(time: number, played: [number, number][] = [[0, time]]) {
    position = time;
    ranges = played;
    fire("timeupdate");
  }
  function frame(mediaTime: number) {
    callback?.(0, {
      mediaTime,
      width: 64,
      height: 36,
      presentedFrames: 1,
      expectedDisplayTime: 0,
      presentationTime: 0,
      processingDuration: 0,
    });
  }
  function finish(event: "stop" | "end" = "stop") {
    controller.abort();
    record(event);
    const last = events.at(-1);
    if (!last) throw Error("Expected a saved position");
    return { ...last, completion: coverage("ranges", [], last).completion };
  }
  fire("playing");
  frame(0);
  advance(0.1);
  return { advance, frame, fire, finish, events, record };
}

it("preserves position but cannot credit a frozen picture on checkpoint, pause or stop", () => {
  const p = player();
  p.advance(86);
  p.record("checkpoint");
  p.fire("pause");
  const last = p.finish();
  expect(p.events.map((event) => event.event)).toEqual(["start", "checkpoint", "pause", "stop"]);
  for (const sample of p.events.slice(1)) {
    expect(sample.position).toBe(86);
    expect(coverage("ranges", [], sample).completion).toBeNull();
    expect(sample.intervals).toEqual([[0, 1]]);
  }
  expect(last.event).toBe("stop");
});

it("does not recover a frozen gap from cumulative played time when frames return", () => {
  const p = player();
  p.advance(86);
  p.frame(86);
  p.advance(87);
  p.frame(87);
  p.advance(88);
  expect(p.finish()).toMatchObject({
    position: 88,
    intervals: [
      [0, 1],
      [86, 88],
    ],
    completion: null,
  });
});

it("retires frame evidence on pause and requires new presentation after resume", () => {
  const p = player();
  p.advance(0.25);
  p.fire("pause");
  p.fire("playing");
  p.advance(88);
  p.record("checkpoint");
  expect(p.events.at(-1)?.intervals).toEqual([[0, 0.25]]);
  p.frame(88);
  p.advance(89);
  expect(p.finish()).toMatchObject({
    position: 89,
    intervals: [
      [0, 0.25],
      [88, 89],
    ],
    completion: null,
  });
});

it("preserves the last played fragment across a seek and bounds the new segment independently", () => {
  const p = player();
  p.advance(0.5);
  p.fire("seeking");
  p.advance(5, [[0, 0.5]]);
  p.fire("seeked");
  p.frame(5);
  p.advance(97, [
    [0, 0.5],
    [5, 97],
  ]);
  expect(p.finish()).toMatchObject({
    position: 97,
    intervals: [
      [0, 0.5],
      [5, 6],
    ],
    completion: null,
  });
});

it("keeps a short play that ends before its second frame", () => {
  const p = player(0.5);
  p.advance(0.5);
  expect(p.finish("end")).toMatchObject({ intervals: [[0, 0.5]], completion: "measured" });
});

it("counts continuous one-frame-per-second playback through the final frame", () => {
  const p = player(4);
  for (const time of [1, 2, 3]) {
    p.frame(time);
    p.advance(time + 0.1);
  }
  p.advance(4);
  expect(p.finish("end")).toMatchObject({ intervals: [[0, 4]], completion: "measured" });
});

it("does not extend an old frame across a short seek without a new picture", () => {
  const p = player();
  p.advance(0.25);
  p.fire("seeking");
  p.advance(0.5, [[0, 0.25]]);
  p.fire("seeked");
  p.advance(90, [
    [0, 0.25],
    [0.5, 90],
  ]);
  expect(p.finish()).toMatchObject({ position: 90, intervals: [[0, 0.25]], completion: null });
});

it("keeps the fraction before the next low-rate frame after resuming a short clip", () => {
  const p = player(4);
  p.frame(1);
  p.advance(1.25);
  p.fire("pause");
  p.fire("playing");
  p.frame(2);
  p.advance(2.1);
  p.frame(3);
  p.advance(4);
  expect(p.finish("end")).toMatchObject({ intervals: [[0, 4]], completion: "measured" });
});

it("only restores the fraction actually replayed after seeking back into a frozen range", () => {
  const p = player();
  p.advance(86);
  p.fire("seeking");
  p.advance(20, [[0, 86]]);
  p.fire("seeked");
  p.frame(20);
  p.advance(20.25, [[0, 86]]);
  expect(p.finish()).toMatchObject({
    position: 20.25,
    intervals: [
      [0, 1],
      [20, 20.25],
    ],
    completion: null,
  });
});
