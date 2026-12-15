import { afterEach, expect, it, vi } from "vitest";
import winter from "../../../tests/fixtures/discover/winter.json";
import { parseLineup } from "../../integrations/anilist/client";
import { series } from "../show/components/catalog-fixture";
import { makeEdition } from "./edition";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("links the actual fan and sequel sources across namesakes without inventing a trait source", async () => {
  vi.stubEnv("Claude_API_KEY", "");
  const sample = parseLineup(winter).media[0];
  if (!sample) throw Error("Missing catalog fixture");
  const anime = (id: number) => ({
    ...sample,
    id,
    quality: 80,
    genres: ["Genre " + String(id)],
    status: "RELEASING",
    sequelIds: [],
    recommendations: [],
    features: { "Genre: Mystery": 1 },
  });
  const seed = { ...anime(1), recommendations: [3, 6], sequelIds: [4] };
  const library = [12, 11].map((tmdbId) => series("Echo", { tmdbId, status: "completed" }));
  const mapping = new Map([1, 2, 3, 4, 5, 6].map((id) => [id, { tmdbId: 10 + id, season: 1 }]));
  const result = await makeEdition(
    [anime(3), anime(4), anime(5), { ...anime(6), features: {} }],
    [],
    [seed, anime(2)],
    [],
    mapping,
    library,
    { "Genre: Mystery": 2 },
    new Set(),
  );
  const source = { tmdbId: 11, title: "Echo" };
  expect(result.picks.find((c) => c.id === 3)).toMatchObject({
    why: "Recommended by fans of Echo",
    source,
  });
  expect(result.sequels[0]?.card).toMatchObject({ why: "Sequel to Echo", source });
  const other = result.picks.find((c) => c.id === 5);
  expect(other?.why).toBe("Your library favours Mystery");
  expect(other?.source).toBeUndefined();
  const wildcard = result.picks.find((c) => c.wildcard);
  expect(wildcard?.id).toBe(6);
  expect(wildcard?.source).toBeUndefined();
});

it("prints only real premiere dates and sorts invalid dates after announced releases", async () => {
  vi.stubEnv("Claude_API_KEY", "");
  vi.stubEnv("MAL_CLIENT_ID", "fictional");
  const dates = [
    { year: 2026, month: 2, day: 31 },
    { year: 2026, month: 4, day: 30 },
    { year: 2024, month: 2, day: 29 },
    { year: 2026, month: 2, day: null },
    { year: 2026, month: null, day: null },
    { year: 2026, month: 2, day: 29 },
    { year: -1, month: 1, day: 1 },
  ];
  const media = dates.map((startDate, index) => ({
    ...winter.data.Page.media[0],
    id: index + 1,
    idMal: index + 20,
    startDate,
    format: "TV",
  }));
  const next = parseLineup({ data: { Page: { media, pageInfo: { hasNextPage: false } } } }).media;
  const mapping = new Map(
    next.map((a) => [a.id, { tmdbId: 100 + a.id, season: 1, malId: a.id + 19 }]),
  );
  const { upcoming } = await makeEdition([], next, [], [], mapping, [], {}, new Set());
  expect(upcoming.map((c) => [c.id, c.premiere, Boolean(c.ratingKey)])).toEqual([
    [3, "29 Feb 2024", true],
    [4, "Feb 2026", false],
    [2, "30 Apr 2026", true],
    [5, "2026", false],
    [1, null, false],
    [6, null, false],
    [7, null, false],
  ]);
});
