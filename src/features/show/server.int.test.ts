import { randomBytes } from "node:crypto";
import { hashPassphrase } from "../../lib/passphrase";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { episodes, shows, watchStates } from "../../db/schema";
import { getDatabase } from "../../db/client";
import * as catalog from "./server";
import { seriesDetails } from "../preview/details";
import { getWatchProviders } from "../../integrations/tmdb/client";
import search from "../../../tests/fixtures/tmdb/search.json";
import show from "../../../tests/fixtures/tmdb/show.json";
import season from "../../../tests/fixtures/tmdb/season.json";
import providers from "../../../tests/fixtures/tmdb/providers.json";

const directory = mkdtempSync(join(tmpdir(), "tracktv-catalog-"));
const seriesId = 95162002;
beforeAll(async () => {
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("base64url")));
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("DATA_DIR", directory);
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (catalog.getShow(seriesId)) catalog.removeShow(seriesId);
});
afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});
function serveCatalog(extra = false) {
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  const transport = vi.fn((url: URL, init: RequestInit) => {
    if (String(url).includes("Fribb/"))
      return Promise.resolve(
        Response.json([
          { anilist_id: 1, themoviedb_id: { tv: seriesId } },
          { anilist_id: 2, themoviedb_id: { tv: 95162001 } },
          { anilist_id: 2, themoviedb_id: { tv: 800 } },
        ]),
      );
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture-token");
    if (url.pathname === "/3/search/tv") {
      expect(url.searchParams.get("query")).toBe("Mallow & Finch");
      return Promise.resolve(
        Response.json({
          results: [...search.results, { ...search.results[0], id: 95162001 }],
        }),
      );
    }
    if (url.pathname === "/3/tv/95162001/watch/providers")
      return Promise.resolve(Response.json(providers));
    if (url.pathname === "/3/tv/" + seriesId.toString())
      return Promise.resolve(
        Response.json({
          ...show,
          ...search.results[0],
          original_name: "Mallow & Finch",
          seasons: [
            { season_number: 0, episode_count: 1 },
            { season_number: 1, episode_count: 2 },
            { season_number: 2, episode_count: extra ? 7 : 6 },
          ],
        }),
      );
    // Shorten the seasons for the range and refresh scenarios.
    const n = Number(url.pathname.split("/").at(-1));
    const count = n === 0 ? 1 : n === 1 ? 2 : extra ? 7 : 6;
    return Promise.resolve(
      Response.json({
        season_number: n,
        episodes: Array.from({ length: count }, (_, i) => ({
          ...season.episodes[0],
          id: n * 100 + i + 1,
          season_number: n,
          episode_number: i + 1,
          air_date: i === 5 ? null : "2020-01-01",
        })),
      }),
    );
  });
  vi.stubGlobal("fetch", transport);
  return transport;
}
it("stores every season atomically, marks the exact prefix and returns library membership", async () => {
  const transport = serveCatalog();
  expect(await catalog.searchTMDB("Mallow & Finch")).toMatchObject([
    {
      tmdbId: seriesId,
      name: "Mallow & Finch",
      firstAirDate: "2018-10-04",
      posterPath: "/mallow-finch.jpg",
      inLibrary: false,
    },
  ]);
  const added = await catalog.addShow(seriesId, {
    kind: "episode",
    seasonNumber: 2,
    episodeNumber: 5,
  });
  expect(added.episodes.map((e) => e.tmdbId)).toEqual([1, 101, 102, 201, 202, 203, 204, 205, 206]);
  expect(added.episodes.filter((e) => e.watched).map((e) => e.tmdbId)).toEqual([
    101, 102, 201, 202, 203, 204, 205,
  ]);
  expect(catalog.listLibrary()).toEqual([added]);
  expect(await catalog.searchTMDB("Mallow & Finch")).toMatchObject([
    { tmdbId: seriesId, inLibrary: true },
  ]);
  transport.mockClear();
  expect(await catalog.addShow(seriesId, { kind: "aired" })).toEqual(added);
  expect(transport).not.toHaveBeenCalled();
});
it("supports toggles, season and prefix marks, status override, metadata refresh and cascading removal", async () => {
  serveCatalog();
  await catalog.addShow(seriesId, { kind: "nothing" });
  catalog.setEpisodeWatched(1, true);
  catalog.setSeasonWatched(seriesId, 2, true);
  catalog.setSeasonWatched(seriesId, 2, false);
  expect(
    catalog
      .getShow(seriesId)
      ?.episodes.filter((e) => e.watched)
      .map((e) => e.tmdbId),
  ).toEqual([1]);
  catalog.markUpTo(seriesId, 2, 2);
  catalog.setEpisodeWatched(101, false);
  expect(
    catalog
      .getShow(seriesId)
      ?.episodes.filter((e) => e.watched)
      .map((e) => e.tmdbId),
  ).toEqual([1, 102, 201, 202]);
  catalog.setManualStatus(seriesId, "paused");
  expect(catalog.getShow(seriesId)?.status).toBe("paused");
  catalog.setManualStatus(seriesId, null);
  expect(catalog.getShow(seriesId)?.status).toBe("watching");
  serveCatalog(true);
  const refreshed = await catalog.refreshShow(seriesId);
  expect(refreshed.episodes).toHaveLength(10);
  const unwatched = refreshed.episodes.find((e) => e.tmdbId === 101);
  expect(unwatched?.changedAt).toEqual(expect.any(String));
  expect(unwatched).toMatchObject({
    watched: false,
    source: "manual",
  });
  catalog.removeShow(seriesId);
  expect(catalog.getShow(seriesId)).toBeNull();
  expect(catalog.listLibrary()).toEqual([]);
  expect(getDatabase().$client.prepare("SELECT COUNT(*) AS n FROM watch_state").get()).toEqual({
    n: 0,
  });
});
it("rejects an invalid coordinate or incomplete season without partially adding a show", async () => {
  const transport = serveCatalog();
  await expect(
    catalog.addShow(seriesId, { kind: "episode", seasonNumber: 2, episodeNumber: 50 }),
  ).rejects.toThrow(/episode/i);
  expect(catalog.listLibrary()).toEqual([]);
  transport
    .mockResolvedValueOnce(Response.json({ ...show, id: seriesId }))
    .mockResolvedValueOnce(Response.json({ season_number: 0, episodes: [{ id: "invalid" }] }));
  await expect(catalog.addShow(seriesId, { kind: "nothing" })).rejects.toThrow();
  expect(catalog.listLibrary()).toEqual([]);
});
it("explains missing TMDB configuration on demand and keeps local reads available", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "");
  expect(catalog.listLibrary()).toEqual([]);
  await expect(catalog.searchTMDB("Mallow & Finch")).rejects.toThrow(/TMDB_API_TOKEN/);
});
it("validates provider payloads and reports upstream failure", async () => {
  const transport = serveCatalog();
  expect((await getWatchProviders(95162001)).results.US?.link).toBe(providers.results.US.link);
  transport.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(getWatchProviders(95162001)).rejects.toThrow(/429/);
});

it("keeps a withdrawn episode's history for its return and keeps it out of active progress", async () => {
  serveCatalog(true);
  await catalog.addShow(seriesId, { kind: "aired" });
  const before = catalog.getShow(seriesId)?.episodes.find((e) => e.tmdbId === 207);
  expect(before?.watched).toBe(true);
  serveCatalog();
  expect(
    (await catalog.refreshShow(seriesId)).episodes.find((e) => e.tmdbId === 207),
  ).toBeUndefined();
  expect(() => {
    catalog.setEpisodeWatched(207, false);
  }).toThrow(/episode/i);
  serveCatalog(true);
  expect((await catalog.refreshShow(seriesId)).episodes.find((e) => e.tmdbId === 207)).toEqual(
    before,
  );
});

it("rejects a refresh finishing after removal and keeps the show removed", async () => {
  const transport = serveCatalog();
  await catalog.addShow(seriesId);
  let deliver: ((response: Response) => void) | undefined;
  const waiting = new Promise<Response>((resolve) => {
    deliver = resolve;
  });
  transport.mockImplementationOnce(() => waiting);
  const pending = catalog.refreshShow(seriesId);
  catalog.removeShow(seriesId);
  deliver?.(Response.json({ ...show, id: seriesId, seasons: [] }));
  await expect(pending).rejects.toThrow(/not in the library/);
  expect(catalog.listLibrary()).toEqual([]);
});

it("adding concurrently applies one initial range, and repeating an add preserves later changes", async () => {
  serveCatalog();
  const [one, two] = await Promise.all([
    catalog.addShow(seriesId, { kind: "aired" }),
    catalog.addShow(seriesId),
  ]);
  expect(one).toEqual(two);
  catalog.setEpisodeWatched(101, false);
  vi.stubEnv("TMDB_API_TOKEN", "");
  expect(
    (await catalog.addShow(seriesId, { kind: "aired" })).episodes.find((e) => e.tmdbId === 101)
      ?.watched,
  ).toBe(false);
});

it("preserves original provenance for already watched episodes in bulk marks", async () => {
  serveCatalog();
  await catalog.addShow(seriesId);
  getDatabase()
    .insert(watchStates)
    .values({
      episodeId: 101,
      watched: true,
      source: "import",
      changedAt: "2021-01-01T00:00:00.000Z",
    })
    .run();
  catalog.markUpTo(seriesId, 1, 2);
  expect(catalog.getShow(seriesId)?.episodes.find((e) => e.tmdbId === 101)).toMatchObject({
    source: "import",
    changedAt: "2021-01-01T00:00:00.000Z",
  });
  catalog.setSeasonWatched(seriesId, 1, true);
  expect(catalog.getShow(seriesId)?.episodes.find((e) => e.tmdbId === 101)?.source).toBe("import");
});

async function servePreview() {
  const transport = serveCatalog();
  // Resolve the anime mapping before substituting series detail responses.
  await catalog.searchTMDB("Mallow & Finch");
  transport.mockClear();
  return transport;
}

it("previews sorted regular seasons and their counts with one detail request", async () => {
  const transport = await servePreview();
  transport.mockResolvedValueOnce(
    Response.json({
      ...show,
      id: seriesId,
      seasons: [
        { season_number: 2, episode_count: 6 },
        { season_number: 0, episode_count: 3 },
        { season_number: 1, episode_count: 2 },
      ],
    }),
  );
  expect(await catalog.previewSeasons(seriesId)).toEqual([
    { seasonNumber: 1, episodeCount: 2 },
    { seasonNumber: 2, episodeCount: 6 },
  ]);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls.map(([url]) => url.pathname)).toEqual(["/3/tv/" + String(seriesId)]);
});

it("rejects conflicting season counts in Search facts and Add, then accepts a corrected preview", async () => {
  const transport = await servePreview();
  const duplicate = {
    ...show,
    id: seriesId,
    name: "Paper Ferry",
    seasons: [
      { id: 701, season_number: 1, episode_count: 2 },
      { id: 702, season_number: 1, episode_count: 9 },
    ],
  };
  for (let attempt = 0; attempt < 3; attempt++)
    transport.mockResolvedValueOnce(Response.json(duplicate));
  await expect.soft(seriesDetails(seriesId, "search")).rejects.toThrow(/duplicate season/);
  await expect.soft(catalog.previewSeasons(seriesId)).rejects.toThrow(/duplicate season/);
  await expect(catalog.addShow(seriesId, { kind: "aired" })).rejects.toThrow(/duplicate season/);
  expect(transport).toHaveBeenCalledTimes(3);
  expect(catalog.listLibrary()).toEqual([]);
  expect(await catalog.previewSeasons(seriesId)).toEqual([
    { seasonNumber: 1, episodeCount: 2 },
    { seasonNumber: 2, episodeCount: 6 },
  ]);
});

it("restores a Show undo batch with mixed watched states and rejects foreign or withdrawn episodes atomically", async () => {
  serveCatalog();
  const show = await catalog.addShow(seriesId);
  const { episodes: entries, ...metadata } = show;
  const first = entries.find((episode) => episode.tmdbId === 101);
  if (!first) throw new Error("Expected regular episode in fixture");
  const other = seriesId + 1;
  const db = getDatabase();
  db.insert(shows)
    .values({ ...metadata, tmdbId: other })
    .run();
  db.insert(episodes)
    .values({ ...first, tmdbId: 501, showId: other })
    .run();
  db.insert(episodes)
    .values({ ...first, tmdbId: 502, active: false })
    .run();
  try {
    catalog.setEpisodeWatched(101, true);
    catalog.restoreWatchStates(seriesId, [
      { episodeId: 101, watched: false },
      { episodeId: 102, watched: true },
    ]);
    const restored = catalog.getShow(seriesId);
    expect(restored?.episodes.filter((e) => e.watched).map((e) => e.tmdbId)).toEqual([102]);
    expect(restored?.episodes.find((e) => e.tmdbId === 101)).toMatchObject({
      source: "manual",
      watched: false,
    });
    for (const invalid of [501, 502, 999]) {
      expect(() => {
        catalog.restoreWatchStates(seriesId, [
          { episodeId: 101, watched: true },
          { episodeId: invalid, watched: false },
        ]);
      }).toThrow(/episode/i);
      expect(catalog.getShow(seriesId)).toEqual(restored);
    }
    expect(catalog.getShow(other)?.episodes[0]).toMatchObject({ source: null, watched: false });
  } finally {
    catalog.removeShow(other);
  }
});

it("rolls back earlier restored states and activity if a later database write fails", async () => {
  serveCatalog();
  const before = await catalog.addShow(seriesId);
  const db = getDatabase();
  db.$client.exec(
    "CREATE TEMP TRIGGER fail_watch_restore BEFORE INSERT ON watch_state WHEN NEW.episode_id = 102 BEGIN SELECT RAISE(ABORT,'simulated write failure'); END",
  );
  try {
    expect(() => {
      catalog.restoreWatchStates(seriesId, [
        { episodeId: 101, watched: true },
        { episodeId: 102, watched: false },
      ]);
    }).toThrow("simulated write failure");
    expect(catalog.getShow(seriesId)).toEqual(before);
  } finally {
    db.$client.exec("DROP TRIGGER fail_watch_restore");
  }
});

it("excludes non-anime and ambiguous mappings before any catalog write", async () => {
  const transport = serveCatalog();
  await expect(catalog.addShow(95162001)).rejects.toThrow(/anime/i);
  expect(catalog.listLibrary()).toEqual([]);
  expect(transport.mock.calls.every(([url]) => !String(url).includes("/tv/95162001"))).toBe(true);
});
it("reads only series facts, excludes specials and never creates library or watch rows", async () => {
  const transport = serveCatalog();
  const detail = await seriesDetails(seriesId);
  expect(detail).toMatchObject({
    title: "Mallow & Finch",
    seasons: 2,
    episodes: 8,
    inLibrary: false,
  });
  expect(transport.mock.calls.some(([url]) => String(url).includes("/season/"))).toBe(false);
  expect(catalog.listLibrary()).toEqual([]);
});

it("rechecks a previously verified catalog after an outage and blocks unverified titles", async () => {
  serveCatalog();
  const lookup = () => catalog.searchTMDB("Mallow & Finch");
  expect(await lookup()).toHaveLength(1);
  const available = fetch;
  const now = Date.now();
  const time = vi.spyOn(Date, "now").mockReturnValue(now + 86400001);
  try {
    vi.stubGlobal("fetch", (url: URL, init: RequestInit) =>
      String(url).includes("Fribb/")
        ? Promise.resolve(new Response("", { status: 503 }))
        : available(url, init),
    );
    expect(await lookup()).toHaveLength(1);
    time.mockReturnValue(now + 2 * 86400000 + 1);
    await expect(lookup()).rejects.toThrow(/anime/i);
    vi.stubGlobal("fetch", available);
    expect(await lookup()).toHaveLength(1);
  } finally {
    time.mockRestore();
  }
});

it("awards one new volume to the winner of overlapping adds", async () => {
  serveCatalog();
  const results = await Promise.all([
    catalog.addWithReceipt(seriesId, { kind: "aired" }),
    catalog.addWithReceipt(seriesId),
  ]);
  expect(results.map((result) => result.inserted).sort()).toEqual([false, true]);
  expect(results[0].name).toBe(catalog.getShow(seriesId)?.name);
  expect((await catalog.addWithReceipt(seriesId)).inserted).toBe(false);
});

it("rejects Search Add if another search withdraws the anime while episodes download", async () => {
  // Isolate the simulated catalog refresh from the outage test.
  vi.resetModules();
  const isolated = await import("./server");
  serveCatalog();
  const available = fetch;
  const lookup = () => isolated.searchTMDB("Mallow & Finch");
  const day = 86400000;
  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  try {
    expect(await lookup()).toHaveLength(1);
    clock.mockReturnValue(start + day - 1000);
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      if (String(url).includes("Fribb/")) return Response.json([]);
      if (url.pathname.endsWith("/season/2")) {
        clock.mockReturnValue(start + day + 1000);
        expect(await lookup()).toEqual([]);
      }
      return available(url, init);
    });
    await expect(isolated.addWithReceipt(seriesId, { kind: "aired" })).rejects.toThrow(/anime/i);
    expect(isolated.listLibrary()).toEqual([]);
    expect(getDatabase().select().from(episodes).all()).toEqual([]);
    expect(getDatabase().select().from(watchStates).all()).toEqual([]);
  } finally {
    clock.mockRestore();
    vi.resetModules();
  }
});

it("checks the tracked series trailer without refreshing episodes or updating progress", async () => {
  const transport = serveCatalog();
  await expect(catalog.trackedTrailer(seriesId)).rejects.toThrow("not in the library");
  expect(transport).not.toHaveBeenCalled();
  const before = await catalog.addShow(seriesId);
  const original = {
    type: "Trailer",
    key: "DemoVideo00",
    official: true,
    site: "YouTube",
    name: "Original trailer",
    published_at: "2011-04-01T00:00:00.000Z",
  };
  const fetch = vi.fn((url: URL) => {
    expect(url.pathname).toBe("/3/tv/" + String(seriesId));
    expect(url.searchParams.get("append_to_response")).toBe("videos");
    return Promise.resolve(
      Response.json({
        ...show,
        id: seriesId,
        videos: {
          results: [{ ...original, key: "DemoVideo01", name: "Season 2 Trailer" }, original],
        },
      }),
    );
  });
  vi.stubGlobal("fetch", fetch);
  expect(await catalog.trackedTrailer(seriesId)).toBe(
    "https://www.youtube.com/watch?v=DemoVideo00",
  );
  expect(fetch).toHaveBeenCalledOnce();
  serveCatalog();
  expect(await catalog.trackedTrailer(seriesId)).toBeNull();
  expect(catalog.getShow(seriesId)).toEqual(before);
});
