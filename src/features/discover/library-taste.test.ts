import { expect, it } from "vitest";
import { buildIdMap } from "../../integrations/idmap/client";
import { episode, series } from "../show/components/catalog-fixture";
import { hiddenPicks } from "./edition";
import { firstEntries } from "./archive-pool";
import { watchedSeeds } from "./library-taste";

const first = { anilist_id: 101, themoviedb_id: { tv: 7 }, season: { tmdb: 1 } };
const second = { ...first, anilist_id: 102, episode_offset: { tmdb: 12 } };
const next = { ...first, anilist_id: 103, season: { tmdb: 2 } };

const watched = (n: number, seasonNumber = 1) => [
  series("Fiction", { episodes: [episode(n, { watched: true, seasonNumber })] }),
];

it("withholds an ambiguous season from taste even when the last row matches", () => {
  const conflict = { ...first, season: { tmdb: 2 } };
  for (const rows of [
    [first, conflict],
    [conflict, first],
    [first, conflict, first],
  ]) {
    const mapping = buildIdMap(rows);
    expect(watchedSeeds(watched(1), mapping)).toEqual([]);
    expect(watchedSeeds(watched(1, 2), mapping)).toEqual([]);
  }
});

it("keeps earlier episodes in their cour without attributing a disputed split to either one", () => {
  const conflict = { ...second, episode_offset: { tmdb: 24 } };
  for (const rows of [
    [second, conflict],
    [conflict, second],
    [second, conflict, second],
  ]) {
    const mapping = buildIdMap([first, ...rows, next]);
    expect(watchedSeeds(watched(12), mapping)).toEqual([101]);
    expect(watchedSeeds(watched(13), mapping)).toEqual([]);
    expect(watchedSeeds(watched(25), mapping)).toEqual([]);
    expect(watchedSeeds(watched(1, 2), mapping)).toEqual([103]);
  }
  expect(watchedSeeds(watched(13), buildIdMap([first, second, next]))).toEqual([102]);
});

it("keeps an uncontradicted split with a missing season on a duplicate", () => {
  const partial = { ...second, season: null };
  for (const rows of [
    [second, partial],
    [partial, second],
  ]) {
    const mapping = buildIdMap([first, ...rows]);
    expect(watchedSeeds(watched(12), mapping)).toEqual([101]);
    expect(watchedSeeds(watched(13), mapping)).toEqual([102]);
  }
});

it("treats a season starting at episode one and a later split as different releases", () => {
  const fromStart = { ...first, anilist_id: second.anilist_id };
  for (const rows of [
    [fromStart, second],
    [second, fromStart],
  ]) {
    const mapping = buildIdMap(rows);
    expect(watchedSeeds(watched(1), mapping)).toEqual([]);
    expect(watchedSeeds(watched(13), mapping)).toEqual([]);
  }
});

const split = { ...second, mal_id: 202 };
const sibling = { ...second, anilist_id: 104, mal_id: 204 };

it.each([{ anilist_id: 102 }, { mal_id: 202 }, { mal_id: 202, themoviedb_id: { tv: 7 } }])(
  "keeps a disputed split out of taste and dismissal when only %j identifies it",
  (partial) => {
    const conflict = { ...partial, season: { tmdb: 1 }, episode_offset: { tmdb: 6 } };
    const rows = [first, split, sibling, next, conflict];
    for (const order of [rows, rows.toReversed()]) {
      const mapping = buildIdMap(order);
      expect(mapping.get(102)).toMatchObject({ tmdbId: 7, malId: null });
      expect(watchedSeeds(watched(6), mapping)).toEqual([101]);
      expect(watchedSeeds(watched(7), mapping)).toEqual([]);
      expect(watchedSeeds(watched(13), mapping)).toEqual([104]);
      expect(watchedSeeds(watched(1, 2), mapping)).toEqual([103]);
      expect(hiddenPicks(mapping, new Set([102]))).toEqual(new Set([102]));
    }
  },
);

it.each([{ anilist_id: 102 }, { mal_id: 202 }])(
  "distinguishes an omitted start from episode one in a split disputed by %j",
  (partial) => {
    const conflict = { ...partial, season: { tmdb: 1 }, episode_offset: { tmdb: 6 } };
    const bare = { anilist_id: 102, mal_id: 202, themoviedb_id: { tv: 7 } };
    const zero = { ...bare, episode_offset: { tmdb: 0 } };
    for (const rows of [
      [first, split, conflict],
      [conflict, split, first],
    ]) {
      expect(firstEntries(buildIdMap([...rows, bare]), new Set()).get(7)).toBe(101);
      expect(firstEntries(buildIdMap([...rows, zero]), new Set()).get(7)).toBeNull();
    }
    // Partial evidence alone cannot rule out a first episode.
    expect(firstEntries(buildIdMap([first, bare, conflict]), new Set()).get(7)).toBeNull();
  },
);

it("a partial link naming season one still contests the first archive slot", () => {
  const row = { mal_id: 202, season: { tmdb: 1 } };
  const mapping = buildIdMap([first, split, row]);
  expect(mapping.get(102)).toMatchObject({ tmdbId: 7, malId: null });
  expect(firstEntries(mapping, new Set()).get(7)).toBeNull();
});

it("isolates unrelated TV coordinates and preserves aliases when only the MAL ID conflicts", () => {
  const otherTv = { mal_id: 202, themoviedb_id: { tv: 8 }, season: { tmdb: 2 } };
  const mapping = buildIdMap([first, split, sibling, otherTv, { anilist_id: 102, mal_id: 999 }]);
  expect(mapping.get(102)).toMatchObject({ tmdbId: 7, malId: null });
  expect(watchedSeeds(watched(13), mapping)).toEqual([102, 104]);
  expect(hiddenPicks(mapping, new Set([102]))).toEqual(new Set([102, 104]));
  expect(firstEntries(mapping, new Set()).get(7)).toBe(101);
});
