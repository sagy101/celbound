import { deferred } from "../../lib/deferred";
import { expect, it, vi } from "vitest";
import { releaseReader } from "./use-release-reader";
const score = { id: 8, mean: 7.13, votes: 157 };
it("reserves a slot for the story and skips departing cards without flooding the provider", async () => {
  const first = deferred<typeof score>();
  const read = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(score);
  const reader = releaseReader(read);
  const controller = new AbortController();
  const active = reader.card(1, 1, "a");
  const queued = reader.card(2, 2, "b", controller.signal);
  const last = reader.card(3, 3, "c");
  controller.abort();
  expect(await reader.story(3, 3, "c")).toEqual(score);
  expect(read.mock.calls).toEqual([
    [1, 1, "a"],
    [3, 3, "c"],
  ]);
  first.resolve(score);
  expect(await Promise.all([active, queued, last])).toEqual([score, null, score]);
  expect(read).toHaveBeenCalledTimes(2);
});
it("joins active reads and invalidates revoked editions, even before their reply", async () => {
  const wait = deferred<typeof score>();
  const read = vi.fn().mockReturnValueOnce(wait.promise).mockResolvedValue(score);
  const reader = releaseReader(read);
  const c = reader.card(1, 2, "a");
  const s = reader.story(1, 2, "a");
  expect(read).toHaveBeenCalledOnce();
  reader.retain([]);
  wait.resolve(score);
  expect(await Promise.all([c, s])).toEqual([null, null]);
  expect(await reader.story(1, 2, "a")).toEqual(score);
  expect(await reader.card(1, 2, "a")).toEqual(score);
  expect(read).toHaveBeenCalledTimes(2);
});
it("lets a later story retry a failed lookup", async () => {
  const read = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue(score);
  const reader = releaseReader(read);
  expect(await reader.card(1, 2, "a")).toBeNull();
  expect(await reader.story(1, 2, "a")).toEqual(score);
  expect(read).toHaveBeenCalledTimes(2);
});
