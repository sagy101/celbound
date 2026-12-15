import { afterEach, expect, it, vi } from "vitest";
import { deferred } from "../../tests/deferred";
import { observeCountry, type CountryRead } from "./observe-country";

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers();
  const saved = Date.now();
  const pending = deferred<{ country: string; saved: number } | null>();
  const read = vi.fn(() => pending.promise);
  const publish = vi.fn<(state: CountryRead) => void>();
  const unsubscribe = vi.fn();
  const subscribe = vi.fn<(refresh: () => void) => () => void>().mockReturnValue(unsubscribe);
  const observer = observeCountry({ read, subscribe }, publish);
  const signal = subscribe.mock.calls[0]?.[0];
  if (!signal) throw Error("No listener");
  return { pending, read, publish, saved, signal, unsubscribe, ...observer };
}

it("never restores a held answer after another tab clears detection", async () => {
  const { pending, read, saved, signal, publish, stop } = setup();
  read.mockResolvedValueOnce(null);
  signal();
  await vi.advanceTimersByTimeAsync(0);
  pending.resolve({ country: "JP", saved });
  await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenLastCalledWith({ status: "ready", country: null });
  expect(vi.getTimerCount()).toBe(0);
  stop();
});

it("withdraws the old country while rereading and rejects stale replies at expiry", async () => {
  const { pending, read, saved, refresh, publish, stop } = setup();
  const old = { country: "FR", saved: saved - 86_400_000 + 10 };
  pending.resolve(old);
  await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenLastCalledWith({ status: "ready", country: "FR" });
  const late = deferred<typeof old>();
  read.mockReturnValueOnce(late.promise);
  refresh();
  expect(publish).toHaveBeenLastCalledWith({ status: "reading", country: null });
  await vi.advanceTimersByTimeAsync(10);
  late.resolve(old);
  await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenLastCalledWith({ status: "ready", country: null });
  expect(vi.getTimerCount()).toBe(0);
  stop();
});

it("rereads on time, reports denied access and recovers on resume", async () => {
  const { pending, read, saved, publish, refresh, stop } = setup();
  read.mockRejectedValueOnce(new DOMException("blocked", "SecurityError"));
  pending.resolve({ country: "FR", saved: saved - 86_400_000 + 10 });
  await vi.advanceTimersByTimeAsync(10);
  expect(publish).toHaveBeenLastCalledWith({ status: "unavailable", country: null });
  read.mockResolvedValueOnce({ country: "JP", saved });
  refresh();
  await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenLastCalledWith({ status: "ready", country: "JP" });
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

it("ignores queued invalidations and held replies after leaving", async () => {
  const { pending, read, saved, publish, signal, stop, unsubscribe } = setup();
  stop();
  expect(unsubscribe).toHaveBeenCalledOnce();
  publish.mockClear();
  signal();
  pending.resolve({ country: "JP", saved });
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("discards future timestamps after the clock moves back", async () => {
  const { pending, saved, publish, stop } = setup();
  pending.resolve({ country: "JP", saved: saved + 1 });
  await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenLastCalledWith({ status: "ready", country: null });
  expect(vi.getTimerCount()).toBe(0);
  stop();
});
