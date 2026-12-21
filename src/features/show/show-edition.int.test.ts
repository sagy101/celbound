import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { episodes, kv, shows } from "../../db/schema";
import { loadIdMap } from "../../integrations/idmap/client";
import { setupSuiteDatabase } from "../../tests/suite-database";
import fall from "../../../tests/fixtures/discover/fall.json";
import { showEdition } from "./show-edition.server";

setupSuiteDatabase("celbound-show-edition-");
const day = 86400000;
let now = Date.UTC(2026, 9, 1);
const request = vi.fn<typeof fetch>();
const links = [
  { anilist_id: 11, mal_id: 21, themoviedb_id: { tv: 7 }, season: { tmdb: 1 } },
  { anilist_id: 12, mal_id: 22, themoviedb_id: { tv: 7 }, season: { tmdb: 2 } },
];
const nudity = { name: "Nudity", rank: 80, isMediaSpoiler: false, isGeneralSpoiler: false };
const catalog = {
  ...fall.data.Page.media[0],
  id: 12,
  idMal: 22,
  format: "TV",
  averageScore: 78,
  tags: [nudity],
  title: { english: "Northern Sea", romaji: "Kita no Umi" },
  startDate: { year: 2026, month: 10, day: 1 },
};
const record = {
  id: 22,
  title: "Kita no Umi",
  start_date: "2026-10-01",
  media_type: "tv",
  mean: 8.1,
  num_scoring_users: 420,
};
function serve(...media: (typeof catalog)[]) {
  request.mockResolvedValueOnce(Response.json(links));
  request.mockResolvedValueOnce(Response.json({ data: { Page: { media } } }));
}

beforeEach(() => {
  now += 3 * day;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("MAL_CLIENT_ID", "fictional");
  vi.stubGlobal("fetch", request);
  const db = getDatabase();
  db.insert(shows)
    .values({
      tmdbId: 7,
      name: "Northern Sea",
      originalName: "Kita no Umi",
      overview: "",
      tmdbStatus: "Returning Series",
      genres: [],
      networks: [],
      addedAt: "2026",
      refreshedAt: "2026",
      lastActivityAt: "2026",
    })
    .run();
  db.insert(episodes)
    .values({ tmdbId: 70, showId: 7, seasonNumber: 2, episodeNumber: 1, name: "An early snowfall" })
    .run();
});
afterEach(() => {
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  request.mockReset();
});

it("uses the selected library season and requests only public release facts", async () => {
  serve(catalog);
  request.mockResolvedValueOnce(Response.json(record));
  expect(await showEdition(7, 2)).toEqual({
    rating: { id: 22, mean: 8.1, votes: 420 },
    score: 78,
    nudity: true,
  });
  expect(request).toHaveBeenCalledTimes(3);
  const body = request.mock.calls[1]?.[1]?.body;
  if (typeof body !== "string") throw Error("Missing edition request");
  expect(JSON.parse(body)).toMatchObject({ variables: { ids: [12] } });
  const mal = request.mock.calls[2];
  if (!mal) throw Error("Missing score request");
  const url = new URL(new Request(...mal).url);
  expect(url.pathname.endsWith("/22")).toBe(true);
  expect(url.searchParams.get("fields")).not.toContain("synopsis");
  expect(getDatabase().select().from(kv).all()).toEqual([]);
});

it("never queries without an active library season and enabled catalog", async () => {
  expect(await showEdition(8, 2)).toBeNull();
  expect(await showEdition(7, 1)).toBeNull();
  expect(await showEdition(7, 0)).toBeNull();
  vi.stubEnv("ANILIST_ENABLED", "0");
  expect(await showEdition(7, 2)).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it.each(
  [
    [links[0]],
    [{ ...links[1], season: null }],
    [{ ...links[1], episode_offset: { tmdb: 12 } }],
    [...links, { ...links[1], anilist_id: 13, mal_id: 23, episode_offset: { tmdb: 12 } }],
    [...links, { ...links[0], season: { tmdb: 2 } }],
    [...links, { ...links[1], anilist_id: 13, mal_id: 23 }],
  ].map((rows) => ({ rows })),
)(
  "withholds a whole-season score for missing, split or disputed mappings $rows",
  async ({ rows }) => {
    request.mockResolvedValueOnce(Response.json(rows));
    expect(await showEdition(7, 2)).toBeNull();
    expect(request).toHaveBeenCalledOnce();
  },
);

it("keeps the matched catalog score and tag when the proposed edition is a remake", async () => {
  serve(catalog);
  request.mockResolvedValueOnce(Response.json({ ...record, start_date: "1996-10-01" }));
  expect(await showEdition(7, 2)).toEqual({ rating: null, score: 78, nudity: true });
});

it("allows missing scores without interpreting genre as evidence of nudity", async () => {
  vi.stubEnv("MAL_CLIENT_ID", "");
  serve({ ...catalog, genres: ["Ecchi"], tags: [], averageScore: 0 });
  expect(await showEdition(7, 2)).toEqual({ rating: null, score: null, nudity: false });
  expect(request).toHaveBeenCalledTimes(2);
});

it("preserves a verified catalog row but skips a conflicting secondary identifier", async () => {
  serve({ ...catalog, idMal: 45 });
  expect(await showEdition(7, 2)).toEqual({ rating: null, score: 78, nudity: true });
  expect(request).toHaveBeenCalledTimes(2);
});

it("rejects a different release returned by the catalog", async () => {
  serve({ ...catalog, id: 21 });
  expect(await showEdition(7, 2)).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it("drops the late rating and advisory if the season mapping changes during lookup", async () => {
  serve(catalog);
  await loadIdMap();
  // Expire only the mapping during the score lookup, keeping AniList fresh.
  vi.setSystemTime(now + day - 100);
  request.mockImplementationOnce(async () => {
    vi.setSystemTime(now + day + 1);
    request.mockResolvedValueOnce(Response.json([]));
    await loadIdMap();
    return Response.json(record);
  });
  expect(await showEdition(7, 2)).toBeNull();
  expect(request).toHaveBeenCalledTimes(4);
});

function soleSeason(firstAirDate: string) {
  const db = getDatabase();
  db.update(episodes).set({ seasonNumber: 1 }).run();
  db.update(shows).set({ firstAirDate }).run();
  request.mockResolvedValueOnce(Response.json([{ ...links[1], season: null }]));
}
it("accepts a unique unnumbered first release with matching title and premiere", async () => {
  soleSeason("2026-10-01");
  request.mockResolvedValueOnce(Response.json({ data: { Page: { media: [catalog] } } }));
  request.mockResolvedValueOnce(Response.json(record));
  expect(await showEdition(7, 1)).toMatchObject({ rating: { id: 22 }, nudity: true });
});
it.each([
  { date: "1995-10-01", name: "Northern Sea" },
  { date: "2026-10-01", name: "Northern Sea II" },
])("rejects an unnumbered edition with a conflicting date or title", async ({ date, name }) => {
  soleSeason(date);
  const row = { ...catalog, title: { english: name, romaji: name } };
  request.mockResolvedValueOnce(Response.json({ data: { Page: { media: [row] } } }));
  expect(await showEdition(7, 1)).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
it("does not assign a bare link to one season of a multi-season show", async () => {
  soleSeason("2026-10-01");
  getDatabase()
    .insert(episodes)
    .values({
      tmdbId: 71,
      showId: 7,
      seasonNumber: 2,
      episodeNumber: 1,
      name: "A break in the clouds",
    })
    .run();
  expect(await showEdition(7, 1)).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});
