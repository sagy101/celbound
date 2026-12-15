import { expect, it } from "vitest";
import fall from "../../../tests/fixtures/discover/fall.json";
import { parseLineup } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import { archiveIds, isPastEntry } from "./archive-pool";

const monday = new Date("2026-12-14T00:00:00Z");
const nextMonday = new Date("2026-12-21T00:00:00Z");
function catalog(size: number) {
  return new Map<number, TvMapping>(
    Array.from({ length: size }, (_, i) => [i + 1, { tmdbId: 1000 + i, season: 1 }]),
  );
}

it("reserves twelve exploration slots while selecting the strongest fan recommendations", () => {
  const mapping = catalog(100);
  const fans = new Map(Array.from({ length: 60 }, (_, i) => [i + 1, i + 1]));
  const ids = archiveIds(mapping, fans, new Set(), monday);
  expect(new Set(ids).size).toBe(50);
  expect(ids).toHaveLength(50);
  expect(ids.filter((id) => fans.has(id))).toEqual(Array.from({ length: 38 }, (_, i) => 60 - i));
  const scarce = archiveIds(catalog(62), fans, new Set(), monday);
  expect(scarce).toHaveLength(50);
  expect(scarce).toContain(61);
  expect(scarce).toContain(62);
  expect(scarce).toContain(13);
  expect(scarce).not.toContain(12);
});

it("samples across the catalog and rotates tied choices on Monday UTC, independent of map order", () => {
  const mapping = catalog(150);
  const connected = new Map([...mapping.keys()].map((id) => [id, 1]));
  for (const fans of [connected, new Map<number, number>()]) {
    const draw = (now: Date) => archiveIds(mapping, fans, new Set(), now);
    const first = draw(monday);
    expect(first).toHaveLength(50);
    expect(first.some((id) => id <= 10)).toBe(true);
    expect(first.some((id) => id > 140)).toBe(true);
    const sunday = new Date(nextMonday.getTime() - 1);
    expect(archiveIds(new Map([...mapping].reverse()), fans, new Set(), sunday)).toEqual(first);
    const threeWeeks = [...first, ...draw(nextMonday), ...draw(new Date("2026-12-28"))];
    expect(new Set(threeWeeks).size).toBe(150);
  }
});

it("shares the week off when fifty-one entries compete for fifty slots", () => {
  const mapping = catalog(51);
  const heldOut = new Set<number>();
  for (let week = 0; week < 51; week++) {
    const now = new Date(monday.getTime() + week * 7 * 86400000);
    const draw = new Set(archiveIds(mapping, new Map(), new Set(), now));
    for (const id of mapping.keys()) if (!draw.has(id)) heldOut.add(id);
  }
  expect(heldOut.size).toBe(51);
});

it("omits excluded series, uncertain starts, competing first entries and later parts", () => {
  const start = { season: 1, offset: 0 };
  const mapping = new Map<number, TvMapping>([
    [1, { tmdbId: 100, ...start }],
    [2, { tmdbId: 100, season: 1, offset: 12 }],
    [3, { tmdbId: 100, season: 2 }],
    [4, { tmdbId: 101, season: 0 }],
    [5, { tmdbId: 102, season: null }],
    [6, { tmdbId: 103, season: 1 }],
    [7, { tmdbId: 103, ...start }],
    [8, { tmdbId: 104, season: 1 }],
    [9, { tmdbId: 104, season: null, disputedStarts: [start, { season: 2, offset: 0 }] }],
    [10, { tmdbId: 105, season: 1 }],
    [11, { tmdbId: 106, season: 1 }],
  ]);
  const fans = new Map([
    [6, 5],
    [11, 2],
    [12, 10],
  ]);
  for (const entries of [mapping, new Map([...mapping].reverse())]) {
    expect(archiveIds(entries, fans, new Set([105]), monday)).toEqual([11, 1]);
  }
});

const sample = parseLineup(fall).media[0];
if (!sample) throw Error("Missing catalog fixture");
const anime: Anime = {
  ...sample,
  format: "TV",
  status: "FINISHED",
  date: { year: 1963, month: null, day: null },
  prequels: [],
};

it("accepts a prior season as soon as the UTC quarter changes, including old or partial dates", () => {
  expect(isPastEntry(anime, monday)).toBe(true);
  const spring = new Date("2026-04-01T00:00:00Z");
  const march = {
    ...anime,
    status: "RELEASING",
    format: "ONA",
    date: { year: 2026, month: 3, day: null },
  };
  expect(isPastEntry(march, new Date(spring.getTime() - 1))).toBe(false);
  expect(isPastEntry(march, spring)).toBe(true);
  const fallShow = {
    ...anime,
    status: "HIATUS",
    format: "TV_SHORT",
    date: { year: 2026, month: 10, day: 1 },
  };
  expect(isPastEntry(fallShow, monday)).toBe(false);
  expect(isPastEntry(fallShow, new Date("2027-01-01"))).toBe(true);
  expect(isPastEntry({ ...anime, date: { year: 2024, month: 2, day: 29 } }, monday)).toBe(true);
});

it("rejects future, ambiguous and invalid premieres", () => {
  for (const date of [
    { year: 2027, month: 1, day: 1 },
    { year: 2026, month: null, day: null },
    { year: null, month: 3, day: 1 },
    { year: 0, month: null, day: null },
    { year: 2025, month: 2, day: 29 },
    { year: 2025, month: 13, day: 1 },
    { year: 2026, month: 9, day: 31 },
  ])
    expect(isPastEntry({ ...anime, date }, monday)).toBe(false);
});

it("withholds inaccessible, unstarted or cancelled releases despite an old premiere", () => {
  for (const status of ["NOT_YET_RELEASED", "CANCELLED", null]) {
    expect(isPastEntry({ ...anime, status }, monday)).toBe(false);
  }
  for (const format of ["MOVIE", "SPECIAL", "OVA", null]) {
    expect(isPastEntry({ ...anime, format }, monday)).toBe(false);
  }
  expect(isPastEntry({ ...anime, prequels: [12] }, monday)).toBe(false);
});
