import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fall from "../../../tests/fixtures/discover/fall.json";
import { searchEdition } from "./show-edition.server";

// Search must work without a configured library database and without progress.
const entry = { anilist_id: 11, mal_id: 21, themoviedb_id: { tv: 7 }, season: { tmdb: 1 } };
const second = { ...entry, anilist_id: 12, mal_id: 22, season: { tmdb: 2 } };
const untitledSeason = { ...entry, season: null };
const request = vi.fn<typeof fetch>();
let day = Date.UTC(2026, 10, 2);
beforeEach(() => {
  day += 3 * 86400000;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(day);
  vi.stubEnv("DATA_DIR", "");
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("MAL_CLIENT_ID", "fixture");
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  request.mockReset();
});
it.each([[entry], [second, entry], [untitledSeason]].map((rows) => ({ rows })))(
  "resolves the first or sole release without a library for $rows",
  async ({ rows }) => {
    request.mockResolvedValueOnce(Response.json(rows));
    const media = [
      {
        ...fall.data.Page.media[0],
        id: 11,
        idMal: 21,
        format: "TV",
        averageScore: 75,
        tags: [{ name: "Nudity", rank: 85, isMediaSpoiler: false, isGeneralSpoiler: false }],
        title: { english: "Aurora", romaji: "Aurora" },
        startDate: { year: 2025, month: 2, day: 2 },
      },
    ];
    request.mockResolvedValueOnce(Response.json({ data: { Page: { media } } }));
    request.mockResolvedValueOnce(
      Response.json({
        id: 21,
        title: "Aurora",
        start_date: "2025-02-02",
        media_type: "tv",
        mean: 8.4,
        num_scoring_users: 300,
      }),
    );
    expect(await searchEdition(7)).toEqual({
      rating: { id: 21, mean: 8.4, votes: 300 },
      score: 75,
      nudity: true,
    });
    const body = request.mock.calls[1]?.[1]?.body;
    if (typeof body !== "string") throw Error("Missing public request");
    expect(JSON.parse(body)).toMatchObject({ variables: { ids: [11] } });
    expect(request).toHaveBeenCalledTimes(3);
  },
);
it.each(
  [
    [second],
    [{ ...entry, season: { tmdb: 0 } }],
    [{ ...entry, episode_offset: { tmdb: 8 } }],
    [untitledSeason, second],
    [entry, { ...second, season: { tmdb: 1 } }],
    [entry, { ...entry, season: { tmdb: 2 } }],
    [{ ...entry, themoviedb_id: { tv: 8 } }],
  ].map((rows) => ({ rows })),
)("skips mismatched, conflicting or partial search mappings $rows", async ({ rows }) => {
  request.mockResolvedValueOnce(Response.json(rows));
  expect(await searchEdition(7)).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});
it("does not send a public lookup when disabled", async () => {
  vi.stubEnv("ANILIST_ENABLED", "0");
  expect(await searchEdition(7)).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
