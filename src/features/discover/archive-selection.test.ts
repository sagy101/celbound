import { choosePicks } from "../../domain/recommend/rank";
import { expect, it } from "vitest";
import { parseLineup } from "../../integrations/anilist/client";
import fall from "../../../tests/fixtures/discover/fall.json";
import { archiveSelection } from "./archive-selection";

const template = parseLineup(fall).media[0];
if (!template) throw Error("No sample");
const anime = [1, 2, 3].map((id) => ({
  ...template,
  id,
  title: "Fiction " + String(id),
  features: { ["Genre: " + String(id)]: 1 },
  genres: [String(id)],
  quality: 0,
  popularity: 100,
  date: { year: 1980 + id, month: 4, day: 15 },
}));
const mapping = new Map(anime.map((a) => [a.id, { tmdbId: 200 + a.id, season: 1 }]));

it("uses local preference, fan evidence and a truthful fallback on older releases", () => {
  const source = { tmdbId: 7, title: "Favourite" };
  const cards = archiveSelection(anime, mapping, new Map([[2, source]]), { "Genre: 3": 50 });
  expect(cards.map((c) => c.id)).toEqual([3, 2, 1]);
  expect(cards[0]).toMatchObject({ premiere: "15 Apr 1983", why: "Your library favours 3" });
  expect(cards[1]).toMatchObject({ source, why: "Recommended by fans of Favourite" });
  expect(cards[2]?.why).not.toMatch(/this season/i);
  expect(JSON.stringify(cards)).not.toMatch(/features|recommendations|originalTitle/);
});

it("keeps the scored reason when the fan source has no title", () => {
  const source = { tmdbId: 7, title: "" };
  const [first] = archiveSelection(anime, mapping, new Map([[3, source]]), { "Genre: 3": 50 });
  expect(first?.why).toBe("Your library favours 3");
  expect(first?.source).toBeUndefined();
});

it("can reveal more than six different past releases without disturbing the first six", () => {
  const sample = anime[0];
  if (!sample) throw Error("Missing anime");
  const pool = Array.from({ length: 15 }, (_, i) => ({
    ...sample,
    id: i + 1,
    genres: [String(i)],
  }));
  const tv = new Map(pool.map((a) => [a.id, { tmdbId: a.id, season: 1 }]));
  const first = archiveSelection(pool, tv, new Map(), {});
  expect(first).toHaveLength(15);
  expect(new Set(first.map((c) => c.id)).size).toBe(15);
  expect(archiveSelection(pool.toReversed(), tv, new Map(), {}).slice(0, 6)).toEqual(
    first.slice(0, 6),
  );
});

it("unblocks Show more without moving the initial six or relaxing the genre cap", () => {
  const sample = anime[0];
  if (!sample) throw Error("Missing anime");
  const genres = [
    ...Array.from({ length: 6 }, (_, i) => [String(i)]),
    ["A", "B"],
    ["A"],
    ["A"],
    ["B"],
    ["B"],
    ["C"],
    ["C"],
  ];
  const rows = genres.map((g, i) => ({
    ...sample,
    id: i + 1,
    genres: g,
    features: {},
    quality: i < 6 ? 100 : i === 11 ? 85 : i === 6 ? 83 : 80,
  }));
  const tv = new Map(rows.map((a) => [a.id, { tmdbId: a.id, season: 1 }]));
  const first = archiveSelection(rows.slice(0, 6), tv, new Map(), {});
  const all = archiveSelection(rows, tv, new Map(), {});
  expect(all.slice(0, 6)).toEqual(first);
  // The numeric limit is the existing seasonal shortlist policy.
  const seasonal = choosePicks(
    rows.map((row) => ({ ...row, recommendedBy: null })),
    {},
    30,
  );
  expect(seasonal).toHaveLength(11);
  expect(all.slice(0, 6).map((c) => c.id)).toEqual(seasonal.slice(0, 6).map((c) => c.id));
  expect(all).toHaveLength(13);
  expect(all.at(-1)?.id).toBe(7);
  const next = all.slice(6, 12);
  expect(next.filter((c) => c.wildcard).map((c) => c.id)).toEqual([12]);
  for (const genre of ["A", "B", "C"])
    expect(next.filter((c) => c.genres.includes(genre))).toHaveLength(2);
  expect(archiveSelection(rows.toReversed(), tv, new Map(), {})).toEqual(all);
  const soleMatch = rows.map((row) =>
    row.id === 7 ? { ...row, features: { "Tag: Quiet": 1 } } : row,
  );
  const protectedPage = archiveSelection(soleMatch, tv, new Map(), { "Tag: Quiet": 0.001 });
  const twoMatches = soleMatch.map((row) =>
    row.id === 13 ? { ...row, features: { "Tag: Quiet": 1 } } : row,
  );
  const weighted = archiveSelection(twoMatches, tv, new Map(), { "Tag: Quiet": 0.001 });
  expect(weighted.slice(6, 11).map((c) => c.id)).toEqual(expect.arrayContaining([7, 13]));
  expect(protectedPage.slice(6, 12).map((c) => c.id)).toContain(7);
});

it("keeps every previously reachable release when extending a short page", () => {
  const tail: [string[], number][] = [
    [["A", "C"], 73],
    [["C"], 77],
    [["B"], 84],
    [["A", "B"], 77],
    [["A"], 76],
    [["A"], 75],
    [["C"], 70],
    [["B"], 85],
    [["B", "C"], 75],
    [["C"], 84],
  ];
  const candidates = [
    ...Array.from({ length: 6 }, (_, i): [string[], number] => [[String(i)], 100]),
    ...tail,
  ].map(([genres, quality], i) => ({
    id: i + 1,
    genres,
    quality,
    popularity: 100,
    recommendedBy: null,
    features: {
      ...Object.fromEntries(genres.map((g) => ["Genre: " + g, 1] as const)),
      "Format: TV": 0.25,
      "Length: short": 0.35,
    },
  }));
  const before = choosePicks(candidates, {}, candidates.length);
  const after = choosePicks(candidates, {}, "archive");
  expect(before.map((p) => p.id)).toContain(7);
  expect(after.map((p) => p.id)).toEqual(expect.arrayContaining(before.map((p) => p.id)));
});

it("carries supported genres and safe tags into earlier-season category picks", () => {
  const releases = anime.map((row) => ({
    ...row,
    genres: ["Fantasy"],
    safeTags: ["Isekai", "Fantasy", "Other"],
  }));
  const [first] = archiveSelection(releases, mapping, new Map(), {});
  expect(first?.themes).toEqual(["Isekai", "Fantasy"]);
  expect(first?.categoryEligible).not.toBe(false);
});

it("keeps low-quality and conflicting releases in archive order but out of category refills", () => {
  const releases = anime.map((row) => ({ ...row, quality: row.id === 1 ? 59 : 80 }));
  const cards = archiveSelection(releases, mapping, new Map(), { "Genre: 2": -50 });
  expect(cards.map((card) => card.id)).toEqual([3, 1, 2]);
  expect(cards.filter((card) => card.categoryEligible !== false).map((card) => card.id)).toEqual([
    3,
  ]);
});
