import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { seasonalLineup } from "../../integrations/anilist/client";
import { loadIdMap } from "../../integrations/idmap/client";
import { makeEdition } from "../discover/edition";
import { releaseRating } from "./release";
import fall from "../../../tests/fixtures/discover/fall.json";

const catalog = {
  ...fall.data.Page.media[0],
  id: 100,
  idMal: 50,
  format: "TV",
  title: { english: "Rainfall", romaji: "Ame" },
  startDate: { year: 2026, month: 10, day: 2 },
};
const record = {
  id: 50,
  title: "Ame",
  start_date: "2026-10-02",
  media_type: "tv",
  mean: 9,
  num_scoring_users: 520,
};
const page = (idMal: number) =>
  Response.json({
    data: { Page: { media: [{ ...catalog, idMal }], pageInfo: { hasNextPage: false } } },
  });
const mal = vi.fn<typeof fetch>();
const day = 86400000;
let start = Date.UTC(2026, 9, 1);
let offset: number;
beforeEach(() => {
  // Keep each case outside earlier catalog caches.
  start += 3 * day;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  offset = 0;
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("MAL_CLIENT_ID", "fictional");
  vi.stubEnv("Claude_API_KEY", "");
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url.includes("raw.githubusercontent.com"))
      return Promise.resolve(
        Response.json([
          {
            anilist_id: 100,
            mal_id: 50,
            themoviedb_id: { tv: 101 },
            season: { tmdb: 1 },
            episode_offset: { tmdb: offset },
          },
        ]),
      );
    if (url.includes("anilist.co"))
      return Promise.resolve(
        page(typeof init?.body === "string" && init.body.includes("WINTER") ? 51 : 50),
      );
    return mal(url, init);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mal.mockReset();
  vi.useRealTimers();
});

async function issue() {
  const media = await seasonalLineup({ year: 2026, name: "FALL" });
  const mapping = await loadIdMap();
  const data = await makeEdition(media, [], [], [], mapping, [], {}, new Set());
  const [card] = data.picks;
  if (!card?.ratingKey) throw Error("Expected a published card");
  return { id: card.id, tmdbId: card.tmdbId, ratingKey: card.ratingKey };
}

it("rejects a superseded key before lookup and a conflicting release during lookup", async () => {
  const card = await issue();
  expect(await releaseRating(card.id, card.tmdbId, "0".repeat(64))).toBeNull();
  expect(mal).not.toHaveBeenCalled();

  mal.mockImplementationOnce(async () => {
    await seasonalLineup({ year: 2027, name: "WINTER" });
    return Response.json(record);
  });
  expect(await releaseRating(card.id, card.tmdbId, card.ratingKey)).toBeNull();
  expect(mal).toHaveBeenCalledOnce();
});

it.each([0, 12])(
  "checks the fresh TV offset %i when a crosswalk changes during lookup",
  async (nextOffset) => {
    await loadIdMap();
    vi.setSystemTime(start + day - 200);
    const card = await issue();
    mal.mockImplementationOnce(async () => {
      vi.setSystemTime(start + day + 1);
      offset = nextOffset;
      await loadIdMap();
      return Response.json(record);
    });
    const rating = await releaseRating(card.id, card.tmdbId, card.ratingKey);
    if (nextOffset === 0) expect(rating).toEqual({ id: 50, mean: 9, votes: 520 });
    else expect(rating).toBeNull();
    expect(mal).toHaveBeenCalledOnce();
  },
);
