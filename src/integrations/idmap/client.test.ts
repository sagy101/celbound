import { expect, it, vi } from "vitest";
import { animeTvIds, buildIdMap, loadIdMap } from "./client";

it("matches split TV editions by season and excludes puppetry even with a catalog link", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      Response.json([
        { mal_id: 17080, anilist_id: 17080, themoviedb_id: { tv: 42836 }, season: { tmdb: 2 } },
        { mal_id: 30549, anilist_id: 21287, themoviedb_id: { tv: 42836 }, season: { tmdb: 3 } },
        { mal_id: 34866, anilist_id: 98231 },
        { mal_id: 38476, anilist_id: 104461, themoviedb_id: { tv: 76075 }, season: { tmdb: 0 } },
        { anilist_id: 98143, themoviedb_id: { tv: 67345 } },
      ]),
    ),
  );
  try {
    const ids = await animeTvIds(),
      map = await loadIdMap();
    expect(ids).toEqual(new Set([25891, 71360, 95213]));
    expect(map.get(17080)).toMatchObject({ tmdbId: 25891, season: 1 });
    expect(map.get(21287)).toMatchObject({ tmdbId: 25891, season: 2 });
    expect(map.get(98231)).toMatchObject({ tmdbId: 71360, season: 1 });
    expect(map.get(104461)).toMatchObject({ tmdbId: 95213, season: 1 });
    expect(map.has(98143)).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

const release = {
  anilist_id: 101,
  mal_id: 201,
  themoviedb_id: { tv: 301 },
  season: { tmdb: 1 },
  episode_offset: { tmdb: 0 },
};

it.each([
  { anilist_id: null, season: { tmdb: 2 } },
  { anilist_id: null, episode_offset: { tmdb: 12 } },
  { mal_id: null, season: { tmdb: 2 } },
  { mal_id: null, episode_offset: { tmdb: 12 } },
  { anilist_id: null, themoviedb_id: null, season: { tmdb: 2 } },
  { mal_id: null, themoviedb_id: null, episode_offset: { tmdb: 12 } },
])("retains TV but vetoes a conflicting partial release in either order %j", (partial) => {
  const other = { ...release, ...partial };
  for (const rows of [
    [release, other],
    [other, release],
    [release, other, release],
  ]) {
    expect(buildIdMap(rows).get(101)).toMatchObject({ tmdbId: 301, malId: null });
  }
});

it("keeps independent seasons and offsets when partial MAL links agree or omit coordinates", () => {
  const second = { ...release, anilist_id: 102, mal_id: 202, episode_offset: { tmdb: 12 } };
  const next = { ...release, anilist_id: 103, mal_id: 203, season: { tmdb: 2 } };
  const rows = [
    release,
    second,
    next,
    { ...second, anilist_id: null },
    { mal_id: 202, themoviedb_id: { tv: 301 } },
  ];
  for (const order of [rows, rows.toReversed()]) {
    const mapping = buildIdMap(order);
    expect(mapping.get(101)?.malId).toBe(201);
    expect(mapping.get(102)?.malId).toBe(202);
    expect(mapping.get(103)?.malId).toBe(203);
  }
});

it.each([
  [12, { season: null }],
  [0, { episode_offset: null }],
  [12, { episode_offset: null, season: null }],
] as const)(
  "retains offset %i when a duplicate omits compatible coordinates %j",
  (offset, partial) => {
    const known = { ...release, episode_offset: { tmdb: offset } };
    const other = { ...known, ...partial };
    for (const rows of [
      [known, other],
      [other, known],
      [other, known, other],
    ]) {
      expect(buildIdMap(rows).get(101)).toEqual({ tmdbId: 301, malId: 201, season: 1, offset });
    }
  },
);

it("does not infer a split from disconnected season and offset evidence", () => {
  const season = { ...release, episode_offset: null };
  const offset = { ...release, season: null, episode_offset: { tmdb: 12 } };
  for (const order of [
    [season, offset],
    [offset, season],
  ]) {
    expect(buildIdMap(order).get(101)).toMatchObject({ tmdbId: 301, season: null, malId: null });
  }
});
