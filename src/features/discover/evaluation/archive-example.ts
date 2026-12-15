import type { Anime } from "../../../integrations/anilist/media";
import { archiveComparison } from "./archive-comparison";

function release(id: number): Anime {
  const year = [1977, 1988, 1997, 2005, 2010, 2016, 2020, 2024, 2026][id - 1] ?? 1999;
  const title = id === 1 || id === 7 ? "Fictional remake" : "Fiction " + String(id);
  return {
    id,
    idMal: null,
    format: "TV",
    title,
    originalTitle: title,
    genres: ["Genre " + String(id)],
    features: id <= 5 ? { "Tag: Quiet": 1 } : id === 6 ? {} : { "Tag: Noise": 1 },
    quality: 80,
    popularity: id * 100,
    status: id === 9 ? "RELEASING" : "FINISHED",
    date: { year: id === 10 ? null : id === 11 ? 2026 : year, month: id === 11 ? 10 : 9, day: 1 },
    poster: null,
    banner: null,
    trailer: null,
    services: [],
    nextAiring: null,
    prequels: id === 12 ? [1] : [],
    sequelIds: [],
    recommendations: [],
  };
}

export function archiveExample() {
  const mapping = new Map(
    Array.from(
      { length: 16 },
      (_, i) => [i + 1, { tmdbId: 200 + Math.min(i + 1, 15), season: 1 }] as const,
    ),
  );
  return {
    now: new Date("2026-12-14T00:00:00Z"),
    mapping,
    excluded: new Set<number>(),
    withdrawn: new Set([213]),
    connections: new Map([[1, 1]]),
    sources: new Map([[1, { title: "Fictional favourite", tmdbId: 50 }]]),
    weights: { "Tag: Quiet": 8, "Tag: Noise": -8 },
    rows: [...Array.from({ length: 13 }, (_, i) => release(i + 1)), release(3), release(99)],
  };
}

export function archiveExperiment() {
  const data = archiveExample();
  return {
    version: 1,
    source: "synthetic",
    apiCalls: 0,
    costUsd: 0,
    scope: "First six archive slots on a shared draw. No impressions or viewing outcomes.",
    example: archiveComparison(data),
    reversed: archiveComparison({ ...data, weights: { "Tag: Quiet": -8, "Tag: Noise": 8 } }),
  };
}
