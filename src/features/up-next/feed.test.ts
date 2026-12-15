import { expect, it } from "vitest";
import { makeFeed } from "./feed";
const first = {
  tmdbId: 1,
  seasonNumber: 1,
  episodeNumber: 1,
  name: "First",
  airDate: "2026-12-01",
  changedAt: null,
  stillPath: null,
  watched: true,
};
const episodes = [
  first,
  {
    tmdbId: 2,
    seasonNumber: 1,
    episodeNumber: 2,
    name: "Second",
    airDate: "2026-12-10",
    changedAt: null,
    stillPath: "/second.jpg",
    watched: false,
  },
  {
    tmdbId: 3,
    seasonNumber: 1,
    episodeNumber: 3,
    name: "Third",
    airDate: "2026-12-11",
    changedAt: null,
    stillPath: null,
    watched: false,
  },
  {
    tmdbId: 4,
    seasonNumber: 1,
    episodeNumber: 4,
    name: "Fourth",
    airDate: "2026-12-18",
    changedAt: null,
    stillPath: null,
    watched: false,
  },
];
const show = {
  tmdbId: 4,
  name: "A series",
  backdropPath: "/poster.jpg",
  status: "watching" as const,
  episodes,
  addedAt: "2026-01-01",
};
const today = "2026-12-12";
it("returns the next unwatched episode with exact artwork, progress and next preview", () => {
  const feed = makeFeed([show], today, "2026-12-10");
  expect(feed.queue).toHaveLength(1);
  expect(feed.queue[0]?.current).toMatchObject({
    id: "2",
    title: "Second",
    ready: 2,
    watched: 1,
    total: 4,
    stillUrl: "https://image.tmdb.org/t/p/w780/second.jpg",
    backdropUrl: "https://image.tmdb.org/t/p/w780/poster.jpg",
    showHref: "/show/4",
  });
  expect(feed.queue[0]?.next).toMatchObject({
    id: "3",
    ready: 1,
    watched: 2,
    stillUrl: "https://image.tmdb.org/t/p/w780/poster.jpg",
  });
  expect(feed.arrivals.map((e) => e.title)).toEqual(["Third"]);
  expect(feed.upcoming.map((e) => e.title)).toEqual(["Fourth"]);
});
it("excludes specials, dropped shows and undated episodes, keeps future releases chronological", () => {
  const later = {
    ...show,
    tmdbId: 8,
    backdropPath: null,
    status: "paused" as const,
    episodes: [
      { ...first, tmdbId: 5, airDate: "2026-12-19" },
      { ...first, tmdbId: 6, airDate: "2026-12-13" },
      { ...first, tmdbId: 7, airDate: "2026-12-20" },
      { ...first, tmdbId: 8, airDate: null },
      { ...first, tmdbId: 9, seasonNumber: 0, airDate: "2026-12-14" },
    ],
  };
  const result = makeFeed([later, show, { ...show, status: "dropped" }], today, null);
  expect(result.queue).toHaveLength(1);
  expect(result.arrivals).toEqual([]);
  expect(result.upcoming.map((e) => e.id)).toEqual(["6", "4", "5"]);
  expect(result.upcoming[0]?.stillUrl).toBeNull();
});
it("does not render a spurious next episode after the last aired episode", () => {
  const result = makeFeed([{ ...show, episodes: episodes.slice(0, 2) }], today, null);
  expect(result.queue[0]?.next).toBeNull();
  expect(makeFeed([], today, null)).toEqual({ queue: [], arrivals: [], upcoming: [], empty: true });
});

it("keeps gaps through today and advances across seasons without counting a watch twice", () => {
  const gap = { ...first, tmdbId: 8, episodeNumber: 2, watched: false, airDate: today };
  const later = { ...first, tmdbId: 9, episodeNumber: 3 };
  const secondSeason = { ...first, tmdbId: 6, seasonNumber: 2, watched: false };
  const entry = { ...show, episodes: [first, gap, later, secondSeason] };
  const { queue } = makeFeed([entry], today, null);
  expect(queue[0]).toMatchObject({
    current: { id: "8", ready: 2, watched: 2, total: 3 },
    next: { id: "6", ready: 1, watched: 0, total: 1 },
  });
});

it("keeps arrivals separate from queue eligibility and omits dropped shows", () => {
  const shows = (["paused", "plan", "dropped"] as const).map((status, index) => ({
    ...show,
    status,
    tmdbId: index + 1,
  }));
  const { queue, arrivals } = makeFeed(shows, today, "2026-12-10");
  expect(queue).toEqual([]);
  expect(arrivals.map((e) => e.showHref)).toEqual(["/show/1", "/show/2"]);
});

it("orders a shuffled queue by season, episode and ID without changing the source", () => {
  const gap = { ...first, tmdbId: 90, episodeNumber: 2, watched: false };
  const rows = [
    { ...gap, tmdbId: 3, seasonNumber: 2, episodeNumber: 1 },
    { ...gap, tmdbId: 4, episodeNumber: 3 },
    gap,
    { ...gap, tmdbId: 10, changedAt: "2026-12-11" },
    first,
  ];
  const { queue } = makeFeed([{ ...show, episodes: rows }], today, null);
  expect(queue[0]).toMatchObject({
    expected: { season: 1, episode: 2, changedAt: "2026-12-11" },
    current: { id: "10", ready: 4 },
    next: { id: "90", ready: 3 },
  });
  expect(rows.map((e) => e.tmdbId)).toEqual([3, 4, 90, 10, 1]);
});
