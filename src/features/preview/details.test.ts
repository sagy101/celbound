import { afterEach, expect, it, vi } from "vitest";
import { seriesDetails } from "./details";
import * as client from "../../integrations/tmdb/client";
import * as ids from "../../integrations/idmap/client";
import * as library from "../show/library";
import sample from "../../../tests/fixtures/tmdb/show.json";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(["search", "discover"] as const)(
  "skips the ID map for %s previews without a TMDB token",
  async (source) => {
    vi.stubEnv("TMDB_API_TOKEN", "");
    const transport = vi.fn(() => Promise.resolve(Response.json([])));
    vi.stubGlobal("fetch", transport);
    await expect(seriesDetails(123, source)).rejects.toThrow(/TMDB read token/);
    expect(transport).not.toHaveBeenCalled();
  },
);

it("retains real TMDB season numbers without specials or episode lookups", async () => {
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  const show = {
    ...sample,
    seasons: [
      { season_number: 3, episode_count: 0 },
      { season_number: 0, episode_count: 27 },
      { season_number: 1, episode_count: 12 },
    ],
  };
  vi.spyOn(ids, "requireAnime").mockResolvedValue();
  vi.spyOn(library, "getShow").mockReturnValue(null);
  const read = vi.spyOn(client, "getTVDetails").mockResolvedValue(show);
  const details = await seriesDetails(show.id);
  expect(read).toHaveBeenCalledExactlyOnceWith(show.id);
  expect(details).toMatchObject({
    poster: "https://image.tmdb.org/t/p/w500/fen-poster.jpg",
    backdrop: "https://image.tmdb.org/t/p/w780/fen-sluice.jpg",
    seasons: 2,
    seasonCounts: [
      { season: 1, episodes: 12 },
      { season: 3, episodes: 0 },
    ],
  });
});

const original = {
  site: "YouTube",
  key: "DemoVideo00",
  official: true,
  type: "Trailer",
  name: "Official Trailer",
  published_at: "2011-04-01T00:00:00.000Z",
};
const rejected = [
  null,
  { ...original, key: "invalid" },
  { ...original, key: "DemoVideo01?x" },
  { ...original, key: "DemoVideo0/" },
  { ...original, key: "DemoVideo01", site: "Vimeo" },
  { ...original, key: "DemoVideo02", type: "Teaser" },
  { ...original, key: "DemoVideo03", official: false },
  { ...original, key: "DemoVideo04", name: "Season 2 Official Trailer" },
  { ...original, key: "DemoVideo05", name: "Final Part Official Trailer" },
  { ...original, key: "DemoVideo06", published_at: "2016-10-30T00:00:00Z" },
  { ...original, key: "DemoVideo07", name: "S2 Official Trailer" },
  { ...original, key: "DemoVideo08", name: "第2期 Official Trailer" },
  { ...original, key: "DemoVideo09", published_at: "invalid" },
];
function respond(body: object) {
  vi.spyOn(ids, "requireAnime").mockResolvedValue();
  vi.spyOn(library, "getShow").mockReturnValue(null);
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  const fetch = vi.fn((url: URL) => {
    expect(url.pathname).toBe("/3/tv/" + String(sample.id));
    return Promise.resolve(Response.json({ ...sample, ...body }));
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

it("gets an official series trailer with Search facts in one request", async () => {
  const fetch = respond({
    name: "Arcade",
    videos: { results: [...rejected, { ...original, name: "Arcade | Official Trailer" }] },
  });
  const result = await seriesDetails(sample.id, "search");
  expect(result).toMatchObject({
    title: "Arcade",
    seriesTrailer: "https://www.youtube.com/watch?v=DemoVideo00",
  });
  expect(fetch.mock.calls.map(([url]) => url.search)).toEqual(["?append_to_response=videos"]);
});

it.each([
  {},
  { videos: null },
  { videos: { results: false } },
  { videos: { results: rejected } },
  { videos: { id: sample.id + 1, results: [original] } },
  { first_air_date: null, videos: { results: [original] } },
])("retains facts when a series trailer is missing or unsafe %#", async (body) => {
  respond(body);
  const result = await seriesDetails(sample.id, "search");
  expect(result.title).toBe(sample.name);
  expect(result).not.toHaveProperty("seriesTrailer");
});

it("does not request or return a general trailer for a Discover release", async () => {
  const fetch = respond({ videos: { results: [original] } });
  expect(await seriesDetails(sample.id)).not.toHaveProperty("seriesTrailer");
  expect(fetch.mock.calls.map(([url]) => url.search)).toEqual([""]);
});

it("rejects a series trailer attached to a different show", async () => {
  respond({ id: sample.id + 1, videos: { results: [original] } });
  await expect(seriesDetails(sample.id, "search")).rejects.toThrow("different series");
});
