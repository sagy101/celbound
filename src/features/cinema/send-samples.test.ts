import { expect, it, vi } from "vitest";
import type { PlaybackSample } from "../../lib/cinema";
import { samplesFor } from "./send-samples";
const pause: PlaybackSample = {
  event: "pause",
  position: 4,
  duration: 10,
  intervals: [[0, 4]],
};
it("orders pauses behind the same in-flight receipt, retries with the same sequence and stops on conflict", async () => {
  const observe = vi.fn();
  const unavailable = vi.fn();
  const result = {
    consumed: false,
    progress: { position: 4, duration: 10 },
    completion: null,
    receipt: null,
  };
  const send = vi
    .fn<Parameters<typeof samplesFor>[1]>()
    .mockRejectedValueOnce(new Error("interrupted"))
    .mockResolvedValueOnce(result)
    .mockResolvedValueOnce(null);
  const queue = samplesFor("session", send, observe, unavailable);
  await Promise.all([
    queue.submit(pause),
    queue.submit({ ...pause, intervals: [], event: "resume" }),
    queue.submit({ ...pause, intervals: [], event: "stop" }),
  ]);
  expect(send.mock.calls.map(([data]) => data.sample.sequence)).toEqual([1, 1, 2]);
  expect(observe).toHaveBeenCalledExactlyOnceWith(result);
  expect(unavailable).toHaveBeenCalledExactlyOnceWith("conflict");
});
it("keeps the original tracks attached to a change and stops writes when disconnected", async () => {
  const send = vi.fn().mockResolvedValue({
    progress: { position: 4, duration: 10 },
    completion: null,
    receipt: null,
  });
  const queue = samplesFor("session", send, vi.fn(), vi.fn());
  const tracks = { audio: "ja", subtitles: "he" };
  await queue.submit({ ...pause, intervals: [], event: "tracks" }, tracks);
  queue.stop();
  await queue.submit({ ...pause, intervals: [] });
  expect(send).toHaveBeenCalledExactlyOnceWith({
    sample: { ...pause, event: "tracks", session: "session", sequence: 1, intervals: [] },
    tracks,
  });
});
