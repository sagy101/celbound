import { deferred } from "../../tests/deferred";
import { expect, it, vi } from "vitest";
import { bindViewReporter, createEditionCache, invalidateDiscoverEditions } from "./edition-cache";
import { reportView } from "./measurement/observe";

const view = { id: 1, position: 1, lead: true, kind: "action" } as const;

it("retires a mounted reader and a pending retry immediately after a local change", async () => {
  const pending = deferred<undefined>();
  const send = vi
    .fn<() => Promise<void>>()
    .mockImplementationOnce(async () => {
      await pending.promise;
      throw Error("Rejected old delivery");
    })
    .mockResolvedValue(undefined);
  const reader = bindViewReporter(send);
  const started = reportView(() => reader("season", view));
  invalidateDiscoverEditions();
  pending.resolve(undefined);
  await started;
  await reader("archive", view);
  expect(send).toHaveBeenCalledTimes(1);
  await bindViewReporter(send)("next", view);
  expect(send).toHaveBeenCalledTimes(2);
});

it("retires both caches and late callbacks across tabs without invoking an edition loader", async () => {
  const other = new BroadcastChannel("celbound.discover");
  try {
    const season = createEditionCache<string>();
    const archive = createEditionCache<string>();
    const pending = deferred<string>();
    const load = vi.fn(() => pending.promise);
    const send = vi.fn<() => void>();
    const reader = bindViewReporter(send);
    const first = season.get("stable", load);
    await archive.get("stable", () => Promise.resolve("archive"));
    other.postMessage(null);
    await expect.poll(() => archive.peek("stable")).toBeNull();
    pending.resolve("late");
    expect(await first).toBe("late");
    expect(season.peek("stable")).toBeNull();
    await reader("late", view);
    await reader("archive", view);
    expect(send).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
    const notified = vi.fn<() => void>();
    other.onmessage = notified;
    invalidateDiscoverEditions();
    const next = bindViewReporter(send);
    await expect.poll(() => notified.mock.calls.length).toBe(1);
    await next("fresh", view);
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    other.close();
  }
});
