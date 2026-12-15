import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { getDatabase } from "../db/client";
import { episodes, kv, shows, watchStates } from "../db/schema";
import { hashPassphrase } from "../lib/passphrase";
import { getShow } from "../features/show/server";
import catalog from "../../tests/fixtures/tmdb/show.json";
import season from "../../tests/fixtures/tmdb/season.json";
import { runMetadataRefresh } from "./metadata-refresh";
import { startMetadataRefresh } from "./scheduler";

const root = mkdtempSync(join(tmpdir(), "tracktv-refresh-"));
const today = Date.parse("2026-05-10T12:00:00Z");
const day = 86400000;
const clock = () => today;
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", root);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});
afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});
function seed(id: number, status: string, age: number) {
  const timestamp = new Date(today - age).toISOString();
  getDatabase()
    .insert(shows)
    .values({
      tmdbId: id,
      name: "Series " + String(id),
      originalName: "Series",
      overview: "",
      tmdbStatus: status,
      genres: [],
      networks: [],
      addedAt: timestamp,
      lastActivityAt: timestamp,
      refreshedAt: timestamp,
    })
    .run();
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { resolve, promise };
}
it("refreshes at the inclusive daily or weekly boundary and skips recent shows", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  seed(1, "Returning Series", day);
  seed(2, "Ended", day * 7);
  seed(3, "Canceled", day * 7 - 1);
  seed(4, "Returning Series", day - 1);
  seed(5, "Canceled", day * 7);
  const refresh = vi.fn<(id: number) => Promise<void>>().mockResolvedValue(undefined);
  expect(await runMetadataRefresh({ now: clock, refresh })).toEqual({
    status: "completed",
    refreshed: 3,
  });
  expect(refresh.mock.calls.map(([id]) => id)).toEqual([1, 2, 5]);
});
it("imports new metadata through the real refresh code and retains manual watch history", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  seed(catalog.id, "Returning Series", day * 8);
  const first = season.episodes[0];
  if (!first) throw new Error("Expected fixture episode");
  getDatabase()
    .insert(episodes)
    .values({
      tmdbId: first.id,
      showId: catalog.id,
      seasonNumber: 1,
      episodeNumber: first.episode_number,
      name: first.name,
    })
    .run();
  const changedAt = "2025-12-15T00:00:00Z";
  getDatabase()
    .insert(watchStates)
    .values({ episodeId: first.id, watched: true, source: "manual", changedAt })
    .run();
  vi.stubGlobal(
    "fetch",
    vi.fn((url: URL) =>
      Promise.resolve(
        Response.json(
          url.pathname.endsWith("/season/1")
            ? season
            : {
                ...catalog,
                seasons: [{ season_number: 1, episode_count: season.episodes.length }],
              },
        ),
      ),
    ),
  );
  await runMetadataRefresh({ now: clock });
  const updated = getShow(catalog.id);
  expect(updated?.episodes).toHaveLength(season.episodes.length);
  expect(updated?.episodes[0]).toMatchObject({ source: "manual", watched: true, changedAt });
});
it("skips overlapping refreshes and releases the database lock after a failure", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  seed(1, "Returning Series", day);
  seed(2, "Returning Series", day);
  const paused = deferred();
  const refresh = vi
    .fn<(id: number) => Promise<void>>()
    .mockImplementationOnce(() => paused.promise)
    .mockRejectedValueOnce(new Error("unreachable"));
  const first = runMetadataRefresh({ now: clock, refresh });
  expect(await runMetadataRefresh({ now: clock, refresh })).toEqual({ status: "locked" });
  expect(refresh).toHaveBeenCalledTimes(1);
  paused.resolve();
  await expect(first).rejects.toThrow(/2/);
  expect(getDatabase().select().from(kv).all()).toEqual([]);
});
it("renews a slow run's lease and recovers abandoned leases", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  vi.useFakeTimers();
  vi.setSystemTime(today);
  seed(1, "Returning Series", day);
  const paused = deferred();
  const refresh = vi
    .fn<() => Promise<void>>()
    .mockImplementationOnce(() => paused.promise)
    .mockResolvedValue(undefined);
  const first = runMetadataRefresh({ refresh });
  await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
  expect(await runMetadataRefresh({ refresh })).toEqual({ status: "locked" });
  const [lease] = getDatabase().select().from(kv).all();
  if (!lease) throw new Error("Expected lock");
  paused.resolve();
  await first;
  getDatabase().insert(kv).values(lease).run();
  vi.setSystemTime(today + day);
  expect(await runMetadataRefresh({ refresh })).toEqual({ status: "completed", refreshed: 1 });
});
it("skips without a token and stops the hourly task on shutdown", async () => {
  vi.stubEnv("TMDB_API_TOKEN", " ");
  const refresh = vi.fn<() => Promise<void>>();
  expect(await runMetadataRefresh({ now: clock, refresh })).toEqual({ status: "unconfigured" });
  expect(refresh).not.toHaveBeenCalled();
  vi.useFakeTimers();
  vi.setSystemTime(today);
  const run = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const stop = startMetadataRefresh(run);
  await vi.advanceTimersByTimeAsync(3600000);
  expect(run).toHaveBeenCalledTimes(2);
  await stop();
  await vi.advanceTimersByTimeAsync(3600000);
  expect(run).toHaveBeenCalledTimes(2);
});

it("stops a displaced owner before the next show and preserves the replacement lease", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  vi.useFakeTimers();
  vi.setSystemTime(today);
  seed(1, "Returning Series", day);
  seed(2, "Returning Series", day);
  const paused = deferred();
  const refresh = vi
    .fn<() => Promise<void>>()
    .mockImplementationOnce(() => paused.promise)
    .mockResolvedValue(undefined);
  const first = runMetadataRefresh({ refresh });
  const replacement = JSON.stringify({ owner: "replacement", expiresAt: today + day });
  getDatabase().update(kv).set({ value: replacement }).run();
  await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
  paused.resolve();
  await expect(first).rejects.toThrow("Cannot renew metadata refresh lease.");
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(getDatabase().select().from(kv).get()?.value).toBe(replacement);
});

it("discards an in-flight metadata download if another worker holds the lease before commit", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  seed(catalog.id, "Returning Series", day);
  const prior = getShow(catalog.id);
  const requested = deferred();
  const paused = deferred();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: URL) => {
      if (url.pathname.endsWith("/season/1")) {
        requested.resolve();
        await paused.promise;
        return Response.json(season);
      }
      return Response.json({
        ...catalog,
        seasons: [{ season_number: 1, episode_count: season.episodes.length }],
      });
    }),
  );
  const worker = runMetadataRefresh({ now: clock });
  await requested.promise;
  getDatabase()
    .update(kv)
    .set({ value: JSON.stringify({ owner: "replacement", expiresAt: today + day }) })
    .run();
  paused.resolve();
  await expect(worker).rejects.toThrow(/lease/);
  expect(getShow(catalog.id)).toEqual(prior);
});
