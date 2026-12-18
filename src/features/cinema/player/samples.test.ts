import { expect, it, vi } from "vitest";
import { coverage } from "../../../domain/playback/coverage";
import { checkpointSchema } from "../checkpoint-contract";
import { sample } from "./samples";

it("rejects impossible telemetry while keeping valid ranges and position", () => {
  const send = vi.fn();
  sample(
    {
      duration: 20,
      currentTime: 19,
      played: { length: 4, start: (i) => i, end: (i) => [21, 1, Infinity, 4][i] ?? 0 },
    },
    "pause",
    send,
  );
  expect(send).toHaveBeenCalledWith({
    duration: 20,
    position: 19,
    event: "pause",
    intervals: [[3, 4]],
  });
});
it("never treats empty measured ranges as a positioning fallback", () => {
  const send = vi.fn();
  const video = {
    duration: 20,
    currentTime: 19,
    played: { length: 0, start: () => 0, end: () => 0 },
  };
  sample(video, "stop", send);
  expect(send).toHaveBeenCalledWith({ duration: 20, position: 19, event: "stop", intervals: [] });
  sample({ ...video, duration: NaN }, "pause", send);
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps a long final stretch through the checkpoint limit after hundreds of skips", () => {
  const played = {
    length: 257,
    start: (i: number) => i * 2,
    end: (i: number) => (i === 256 ? 3600 : i * 2 + 1),
  };
  const send = vi.fn<Parameters<typeof sample>[2]>();
  sample({ duration: 3600, currentTime: 3600, played }, "end", send);
  expect(send).toHaveBeenCalledTimes(1);
  const event = checkpointSchema.parse({
    ...send.mock.calls[0]?.[0],
    session: crypto.randomUUID(),
    sequence: 1,
  });
  expect(event.intervals).toHaveLength(256);
  expect(coverage("ranges", [], event).completion).toBe("measured");
  expect(event.intervals?.at(-1)).toEqual([512, 3600]);
});

it("merges overlapping and repeated ranges before dropping short fragments", () => {
  const played = {
    length: 258,
    start: (i: number) => (i < 256 ? 50 : i === 256 ? 40 : 0),
    end: (i: number) => (i < 256 ? 80 : i === 256 ? 52 : 30),
  };
  const send = vi.fn();
  sample({ duration: 100, currentTime: 80, played }, "pause", send);
  expect(send).toHaveBeenCalledWith({
    event: "pause",
    duration: 100,
    position: 80,
    intervals: [
      [0, 30],
      [40, 80],
    ],
  });
});
