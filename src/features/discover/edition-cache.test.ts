import { expect, it, vi } from "vitest";
import { createEditionCache, invalidateDiscoverEditions } from "./edition-cache";
it("uses one issue for rapid revisits until eligibility changes or its freshness ends", async () => {
  const cache = createEditionCache<string>();
  const load = vi
    .fn()
    .mockResolvedValueOnce("old")
    .mockResolvedValueOnce("new")
    .mockResolvedValueOnce("later");
  const first = cache.get("a", load, 0);
  expect(cache.get("a", load, 1)).toBe(first);
  expect(await first).toBe("old");
  expect(cache.peek("a", 2)).toBe("old");
  expect(cache.peek("b", 2)).toBeNull();
  expect(await cache.get("b", load, 2)).toBe("new");
  expect(cache.peek("b", 3600000)).toBeNull();
  expect(await cache.get("b", load, 3600001)).toBe("later");
  expect(load).toHaveBeenCalledTimes(3);
  expect(createEditionCache<string>().peek("b", 3600002)).toBeNull();
});
it("never resurrects obsolete work or caches a failure", async () => {
  const cache = createEditionCache<string>();
  let finish!: (value: string) => void;
  const pending = cache.get(
    "old",
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  await cache.get("new", () => Promise.resolve("latest"));
  finish("expired");
  await pending;
  expect(cache.peek("new")).toBe("latest");
  await expect(cache.get("broken", () => Promise.reject(new Error("offline")))).rejects.toThrow(
    "offline",
  );
  expect(await cache.get("broken", () => Promise.resolve("online"))).toBe("online");
});

it("forgets seasonal and archive editions without loading until the next visit", async () => {
  const season = createEditionCache<string>();
  const archive = createEditionCache<string[]>();
  const load = vi
    .fn<() => Promise<string>>()
    .mockResolvedValueOnce("before")
    .mockResolvedValueOnce("after");
  const earlier = vi
    .fn<() => Promise<string[]>>()
    .mockResolvedValueOnce(["before"])
    .mockResolvedValueOnce(["after"]);
  await Promise.all([season.get("same", load, 0), archive.get("same", earlier, 0)]);
  invalidateDiscoverEditions();
  expect(season.peek("same", 1)).toBeNull();
  expect(archive.peek("same", 1)).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
  expect(earlier).toHaveBeenCalledTimes(1);
  const next = season.get("same", load, 2);
  expect(season.get("same", load, 3)).toBe(next);
  expect(await next).toBe("after");
  expect(await archive.get("same", earlier, 3)).toEqual(["after"]);
  expect(load).toHaveBeenCalledTimes(2);
  expect(earlier).toHaveBeenCalledTimes(2);
  expect(season.peek("same", 300001)).toBe("after");
  expect(season.peek("same", 300002)).toBeNull();
});

it("keeps late success and failure from an earlier consent period out of the next visit", async () => {
  const season = createEditionCache<string>();
  const archive = createEditionCache<string>();
  let finish!: (value: string) => void;
  let fail!: (error: Error) => void;
  const oldSeason = season.get(
    "same",
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const oldArchive = archive.get(
    "same",
    () =>
      new Promise<string>((_, reject) => {
        fail = reject;
      }),
  );
  invalidateDiscoverEditions();
  const fresh = () => Promise.resolve("fresh");
  const next = season.get("same", fresh);
  const earlier = archive.get("same", fresh);
  expect(next).not.toBe(oldSeason);
  expect(earlier).not.toBe(oldArchive);
  await Promise.all([next, earlier]);
  finish("stale");
  fail(Error("offline"));
  await oldSeason;
  await expect(oldArchive).rejects.toThrow("offline");
  expect(season.peek("same")).toBe("fresh");
  expect(archive.peek("same")).toBe("fresh");
});
