import { expect, it, vi } from "vitest";
import { createEditionCache } from "./edition-cache";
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
