import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { buildIdMap } from "../../integrations/idmap/client";
import { mediaSchema } from "../../integrations/anilist/media";
import { cachedAnime, seasonalLineup } from "../../integrations/anilist/client";
import { releaseMatch, releaseRating } from "./release";
import fall from "../../../tests/fixtures/discover/fall.json";
setupSuiteDatabase("release-rating-");
const row = { anilist_id: 100, mal_id: 50, themoviedb_id: { tv: 101 }, season: { tmdb: 1 } };
const source = {
  ...fall.data.Page.media[0],
  id: 100,
  idMal: 50,
  format: "TV",
  title: { english: "Rainfall", romaji: "Ame" },
  startDate: { year: 2026, month: 10, day: 2 },
};
const anime = mediaSchema.parse(source);
const mapping = buildIdMap([row]).get(100);
beforeEach(() => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("MAL_CLIENT_ID", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it("suppresses ambiguous joins while retaining tracking mappings", () => {
  for (const conflicting of [
    { mal_id: 51 },
    { anilist_id: 101 },
    { season: { tmdb: 2 } },
    { episode_offset: { tmdb: 12 } },
    { anilist_id: 102, themoviedb_id: { tv: 102 } },
  ]) {
    const map = buildIdMap([row, { ...row, ...conflicting }]);
    expect(map.get(100)?.tmdbId).toBe(101);
    expect(releaseMatch(anime, map.get(100)).kind).not.toBe("candidate");
  }
});
it("distinguishes missing evidence, contradictory IDs, corrected specials and separate cours", () => {
  const second = { ...row, anilist_id: 101, mal_id: 51, episode_offset: { tmdb: 12 } };
  const special = {
    anilist_id: 104461,
    mal_id: 38476,
    themoviedb_id: { tv: 76075 },
    season: { tmdb: 0 },
  };
  const index = buildIdMap([row, second, special]);
  const tested = [
    releaseMatch(anime, index.get(100)),
    releaseMatch({ ...anime, id: 101, idMal: 51 }, index.get(101)),
    releaseMatch({ ...anime, id: 104461, idMal: 38476 }, index.get(104461)),
    releaseMatch({ ...anime, idMal: null }, mapping),
    releaseMatch({ ...anime, date: { ...anime.date, day: null } }, mapping),
    releaseMatch({ ...anime, idMal: 55 }, mapping),
    releaseMatch({ ...anime, format: "SPECIAL" }, mapping),
  ];
  expect(tested.map((t) => t.kind)).toEqual([
    "candidate",
    "candidate",
    "candidate",
    "missing",
    "missing",
    "conflict",
    "conflict",
  ]);
  expect(tested[1]).toMatchObject({ release: { id: 51 } });
  expect(tested[2]).toMatchObject({ release: { id: 38476 } });
});
it("refuses unknown IDs and validates a single already loaded edition without any bulk request", async () => {
  vi.stubEnv("MAL_CLIENT_ID", "fixture-only");
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ data: { Page: { media: [source], pageInfo: { hasNextPage: false } } } }),
    )
    .mockResolvedValueOnce(Response.json([row]))
    .mockResolvedValueOnce(
      Response.json({
        id: 50,
        title: "Ame",
        media_type: "tv",
        start_date: "2026-10-02",
        mean: 9,
        num_scoring_users: 520,
      }),
    );
  vi.stubGlobal("fetch", transport);
  const match = releaseMatch(anime, mapping);
  if (match.kind !== "candidate") throw Error("Expected public edition");
  expect(await releaseRating(999, 101, match.key)).toBeNull();
  expect(transport).not.toHaveBeenCalled();
  await seasonalLineup({ year: 2026, name: "FALL" });
  expect(transport.mock.calls[0]?.[1]?.body).toContain("idMal");
  expect(await releaseRating(100, 555, match.key)).toBeNull();
  expect(await releaseRating(100, 101, match.key)).toEqual({ id: 50, mean: 9, votes: 520 });
  expect(transport).toHaveBeenCalledTimes(3);
});

it("declines stale or contradictory cached release identities", async () => {
  vi.stubEnv("MAL_CLIENT_ID", "fixture-only");
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        data: {
          Page: {
            media: [
              { ...source, id: 123 },
              { ...source, id: 124 },
            ],
            pageInfo: { hasNextPage: false },
          },
        },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        data: {
          Page: { media: [{ ...source, id: 123, idMal: 501 }], pageInfo: { hasNextPage: false } },
        },
      }),
    );
  vi.stubGlobal("fetch", transport);
  await seasonalLineup({ year: 2027, name: "FALL" });
  await seasonalLineup({ year: 2027, name: "WINTER" });

  expect(cachedAnime(123)).toBeNull();
  expect(cachedAnime(124)?.idMal).toBe(50);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3600001);
  try {
    expect(cachedAnime(124)).toBeNull();
  } finally {
    clock.mockRestore();
  }
});
it("never enriches a lineup in bulk or changes selection with a configured client", async () => {
  const { makeEdition } = await import("../discover/edition");
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", send);
  vi.stubEnv("Claude_API_KEY", "");
  const get = () => makeEdition([anime], [], [], [], buildIdMap([row]), [], {}, new Set());
  vi.stubEnv("MAL_CLIENT_ID", "");
  const disabled = await get();
  expect(disabled.picks[0]?.ratingKey).toBeUndefined();
  vi.stubEnv("MAL_CLIENT_ID", "fixture-only");
  const enabled = await get();
  const card = enabled.picks[0];
  if (!card) throw Error("Missing release");
  const { ratingKey, ...published } = card;
  expect(ratingKey).toMatch(/^[a-f0-9]{64}$/);
  expect(published).toEqual(disabled.picks[0]);
  expect(JSON.stringify(enabled)).not.toMatch(/idMal|fixture-only|malId/);
  expect(send).not.toHaveBeenCalled();
});

it("rejects negative season coordinates without requiring a TMDB season for a known release", () => {
  const link = { tmdbId: 101, malId: 50 };
  expect(releaseMatch(anime, { ...link, season: -1 }).kind).toBe("conflict");
  expect(releaseMatch(anime, { ...link, season: null }).kind).toBe("candidate");
});

it("invalidates earlier release lookups only when identifying evidence changes", () => {
  if (!mapping) throw Error("Missing TV mapping");
  function key(item = anime, link = mapping) {
    const match = releaseMatch(item, link);
    if (match.kind !== "candidate") throw Error("Missing edition");
    return match.key;
  }
  const original = key();
  expect(key({ ...anime, quality: 1, popularity: 1, poster: null })).toBe(original);
  for (const item of [
    { ...anime, title: "Rainfall 2" },
    { ...anime, originalTitle: "Ame 2" },
    { ...anime, format: "TV_SHORT" },
    { ...anime, date: { ...anime.date, year: 2025 } },
  ])
    expect(key(item)).not.toBe(original);
  expect(key({ ...anime, idMal: 51 }, { ...mapping, malId: 51 })).not.toBe(original);
  expect(key(anime, { ...mapping, season: 2 })).not.toBe(original);
  expect(key(anime, { ...mapping, offset: 12 })).not.toBe(original);
});
