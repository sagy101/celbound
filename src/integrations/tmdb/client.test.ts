import { afterEach, expect, it, vi } from "vitest";
import show from "../../../tests/fixtures/tmdb/show.json";
import season from "../../../tests/fixtures/tmdb/season.json";
import {
  downloadShow,
  getTVDetails,
  searchTV,
  seriesTrailer,
  tmdbAvailability,
  tmdbConfigured,
} from "./client";
import { showSchema } from "./schemas";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it.each([undefined, "", " \t"])(
  "keeps catalog access off for a missing or blank token (%j)",
  async (token) => {
    vi.stubEnv("TMDB_API_TOKEN", token);
    const transport = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", transport);
    expect(tmdbConfigured()).toBe(false);
    expect(tmdbAvailability()).toBe("tmdb-missing");
    await expect(searchTV("Announced")).rejects.toThrow(/TMDB_API_TOKEN/);
    expect(transport).not.toHaveBeenCalled();
  },
);

it("recognizes a padded token and sends only its trimmed value to TMDB", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "  fixture-token \t");
  const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ results: [] }));
  vi.stubGlobal("fetch", transport);
  expect(tmdbConfigured()).toBe(true);
  expect(tmdbAvailability()).toBe("tmdb-configured");
  await searchTV("Announced");
  expect(transport).toHaveBeenCalledOnce();
  expect(transport.mock.calls[0]?.[1]?.headers).toMatchObject({
    Authorization: "Bearer fixture-token",
  });
});

it("reads all ten episodes in a complete first season and normalizes their metadata", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  const transport = vi
    .fn<(url: URL) => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json({ ...show, seasons: show.seasons.filter((s) => s.season_number === 1) }),
    )
    .mockResolvedValueOnce(Response.json(season));
  vi.stubGlobal("fetch", transport);
  const result = await downloadShow(show.id);
  expect(transport.mock.calls.map(([url]) => url.pathname)).toEqual([
    "/3/tv/95162001",
    "/3/tv/95162001/season/1",
  ]);
  expect(result.episodes.map((e) => e.episodeNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(result.show).toMatchObject({
    tmdbId: 95162001,
    name: "The Clockwork Fen",
    originalName: "Le marais à ressort",
    networks: ["Dovetail Relay"],
  });
  expect(result.episodes[0]).toMatchObject({
    tmdbId: 95230107,
    name: "A Reed That Ticks",
    airDate: "2013-09-07",
    runtime: 28,
    stillPath: "/fen-reed.jpg",
  });
});
it.each([0, 1])("rejects duplicate season %i before downloading episodes", async (number) => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  const transport = vi.fn(() =>
    Promise.resolve(
      Response.json({
        ...show,
        seasons: [
          { season_number: number, episode_count: 2 },
          { season_number: number, episode_count: 9 },
        ],
      }),
    ),
  );
  vi.stubGlobal("fetch", transport);
  await expect(getTVDetails(show.id)).rejects.toThrow(/duplicate season/);
  await expect(downloadShow(show.id)).rejects.toThrow(/duplicate season/);
  expect(transport).toHaveBeenCalledTimes(2);
});

it("rejects a duplicate episode position rather than marking the wrong episode", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  vi.stubGlobal(
    "fetch",
    vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(
        Response.json({ ...show, seasons: show.seasons.filter((s) => s.season_number === 1) }),
      )
      .mockResolvedValueOnce(
        Response.json({
          ...season,
          episodes: [...season.episodes, { ...season.episodes[0], id: 999999 }],
        }),
      ),
  );
  await expect(downloadShow(show.id)).rejects.toThrow(/coordinates/);
});
it("normalizes an empty first-air date on a search result", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        results: [{ id: 1, name: "Announced", poster_path: null, first_air_date: "" }],
      }),
    ),
  );
  expect((await searchTV("Announced")).results[0]?.first_air_date).toBeNull();
});

it.each(["劇場版 風の駅 予告編", "風の駅 第2章 予告編", "OVA Trailer", "Chapter II Trailer"])(
  "skips %s even when the edition predates the series premiere",
  (name) => {
    const entry = {
      site: "YouTube",
      type: "Trailer",
      official: true,
      published_at: "2011-03-01T00:00:00Z",
      key: "DemoVideo01",
      name,
    };
    const series = { ...entry, key: "DemoVideo02", name: "Official Trailer" };
    const select = (results: (typeof entry)[]) =>
      seriesTrailer(showSchema.parse({ ...show, videos: { results } }));
    expect(select([entry, series])).toBe("https://www.youtube.com/watch?v=DemoVideo02");
    expect(select([entry])).toBeUndefined();
  },
);

it("checks the series before accepting a public Wikidata ID for a provider link", async () => {
  const { getSeriesEntity } = await import("./client");
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ id: 6, wikidata_id: "Q42" }))
    .mockResolvedValueOnce(Response.json({ id: 7, wikidata_id: "Q42/elsewhere" }))
    .mockResolvedValueOnce(Response.json({ id: 7, wikidata_id: null }))
    .mockResolvedValueOnce(Response.json({ id: 7, wikidata_id: "Q42" }));
  vi.stubGlobal("fetch", fetcher);
  await expect(getSeriesEntity(7)).rejects.toThrow("different series");
  await expect(getSeriesEntity(7)).rejects.toThrow();
  expect(await getSeriesEntity(7)).toBeNull();
  expect(await getSeriesEntity(7)).toBe("Q42");
});
