import { expect, it } from "vitest";
import { buildIdMap } from "../integrations/idmap/client";
import { calendarSeasons, parseLineup } from "../integrations/anilist/client";
import { updateProfile, affinity } from "../domain/taste/profile";
import { choosePicks, rerankPicks } from "../domain/recommend/rank";
import winter from "../../tests/fixtures/discover/winter.json";
import ids from "../../tests/fixtures/discover/id-map.json";

it("maps TV separately from movies and declines conflicting identities", () => {
  const index = buildIdMap([
    ...ids,
    { anilist_id: 999, themoviedb_id: { movie: [123] } },
    { anilist_id: 777, themoviedb_id: { tv: 890 } },
    { anilist_id: 777, themoviedb_id: { tv: 891 } },
  ]);
  expect(index.get(920001)?.tmdbId).toBe(850001);
  expect(index.has(999)).toBe(false);
  expect(index.has(777)).toBe(false);
});
it("rolls the seasonal year and reads the English title of a winter release", () => {
  expect(calendarSeasons(new Date("2026-12-12T12:00:00Z"))).toEqual([
    { name: "FALL", year: 2026 },
    { name: "WINTER", year: 2027 },
  ]);
  expect(parseLineup(winter).media[0]?.title).toBe(
    "The Paper Observatory Season 3: The Clock That Counted Winter Twice",
  );
});
it("decays taste after a year, counts each observation once and slows repeated tags", () => {
  const now = Date.UTC(2026, 0, 1),
    feature = { "Genre: Drama": 1 };
  const event = { key: "show:1", weight: 3, at: now, features: feature };
  const once = updateProfile(undefined, [event], now);
  const twice = updateProfile(once, [event], now);
  expect(twice).toEqual(once);
  const later = updateProfile(once, [], now + 365 * 86400000);
  expect(later.weights["Genre: Drama"]).toBeCloseTo(1.5);
  const many = updateProfile(
    once,
    [
      { ...event, key: "show:2" },
      { ...event, key: "show:3" },
    ],
    now,
  );
  expect(affinity(many.weights, feature)).toBeLessThan(affinity(once.weights, feature) * 2);
  const corrected = updateProfile(once, [{ ...event, weight: -2 }], now);
  expect(corrected.weights["Genre: Drama"]).toBe(-2);
});
it("reserves a wildcard and caps every genre at two per six", () => {
  const candidates = Array.from({ length: 16 }, (_, i) => ({
    id: i + 1,
    genres: [i < 9 ? "Drama" : i < 12 ? "Mystery" : "Comedy"],
    features: { ["Genre: " + (i < 9 ? "Drama" : i < 12 ? "Mystery" : "Comedy")]: 1 },
    quality: i === 15 ? 98 : 80,
    popularity: 8000,
    recommendedBy: null,
  }));
  const picks = choosePicks(candidates, { "Genre: Drama": 8 }, 6);
  expect(picks).toHaveLength(6);
  expect(picks.filter((p) => p.wildcard)).toHaveLength(1);
  for (const g of ["Drama", "Mystery", "Comedy"])
    expect(
      picks.filter((p) => candidates.find((c) => c.id === p.id)?.genres.includes(g)).length,
    ).toBeLessThanOrEqual(2);
  expect(picks.find((p) => p.wildcard)?.id).toBe(16);
});

it("ranks unseen completions from earlier taste evidence without training on the hold-out", () => {
  const at = Date.UTC(2026, 1, 1);
  const finished = ["Drama", "Drama", "Adventure", "Drama"];
  const features = (genre: string) => ({ ["Genre: " + genre]: 1 });
  const history = finished
    .slice(0, -1)
    .map((g, i) => ({ key: String(i), at: at + i, weight: 4, features: features(g) }));
  const trained = updateProfile(undefined, history, at + 5);
  const candidates = ["Mystery", "Comedy", "Drama", "Sports", "Adventure", "Horror"].map(
    (g, i) => ({
      id: i,
      genres: [g],
      features: features(g),
      popularity: 100,
      quality: 75,
      recommendedBy: null,
    }),
  );
  const holdout = finished.at(-1);
  const ranked = choosePicks(candidates, trained.weights, 3).map(
    (p) => candidates.find((c) => c.id === p.id)?.genres[0],
  );
  expect(ranked.indexOf(holdout ?? "")).toBe(0);
});
it("accepts a model reordering and rejects injected, duplicated or missing titles", () => {
  const picks = [
    { id: 1, why: "Local match", wildcard: false },
    { id: 2, why: "A wildcard", wildcard: true },
  ];
  expect(rerankPicks(picks, (ids) => [...ids].reverse())).toEqual([picks[1], picks[0]]);
  expect(() => rerankPicks(picks, () => [9, 1])).toThrow(/new title/);
  expect(() => rerankPicks(picks, () => [1, 1])).toThrow(/exactly once/);
  expect(() => rerankPicks(picks, () => [1])).toThrow(/exactly once/);
});
it("caps sparse single-genre editions and explains recommendations without invented scores", () => {
  const free = Array.from({ length: 14 }, (_, id) => ({
    id,
    genres: ["Genre " + String(id)],
    features: {},
    quality: 0,
    popularity: id * 10,
    recommendedBy: id === 3 ? "The Bellmaker of East Ferry" : null,
  }));
  const full = choosePicks(free, {}, 12);
  expect(full).toHaveLength(12);
  expect(full.filter((p) => p.wildcard)).toHaveLength(2);
  expect(full[0]?.why).toContain("The Bellmaker of East Ferry");
  expect(full.find((p) => p.wildcard)?.why).toContain("popular");
  expect(full.some((p) => p.why === "Popular this season")).toBe(true);
  expect(
    choosePicks(
      free.map((c) => ({ ...c, genres: ["Drama"] })),
      {},
      6,
    ),
  ).toHaveLength(2);
  expect(choosePicks([], {}, 6)).toEqual([]);
});

it("explains a match with the same positive, sublinear evidence that scores it", () => {
  const candidate = {
    id: 101,
    recommendedBy: null,
    genres: ["Drama"],
    features: {
      "Tag: Male Protagonist": 1,
      "Tag: Primarily Female Cast": 1,
      "Genre: Drama": 1,
      "Tag: Time Travel": 0.9,
      "Tag: School": 0.5,
      "Tag: Racing": 0,
      "Genre: Action": 1,
    },
    quality: 78,
    popularity: 300,
  };
  const weights = {
    "Tag: Male Protagonist": 400,
    "Tag: Primarily Female Cast": 200,
    "Genre: Drama": 10,
    "Tag: Time Travel": 8,
    "Tag: School": 22,
    "Tag: Racing": 999,
    "Genre: Action": -15,
  };
  expect(choosePicks([candidate], weights, 1)[0]?.why).toBe(
    "Your library favours Drama and Time Travel",
  );
  expect(choosePicks([candidate], { "Tag: Male Protagonist": 400 }, 1)[0]?.why).toBe(
    "78% on AniList",
  );
  expect(choosePicks([candidate], { "Tag: Racing": 999 }, 1)[0]?.why).toBe("78% on AniList");
});
