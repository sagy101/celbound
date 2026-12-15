import { eq } from "drizzle-orm";
import { z } from "zod";
import { kv } from "../../db/schema";
import { getDatabase } from "../../db/client";
import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import type { LibraryShow } from "../show/types";
const key = "discover/airtimes";
const airtimes = z.record(z.string(), z.int().positive());
export function saveAirtimes(
  anime: Anime[],
  mapping: Map<number, TvMapping>,
  library: LibraryShow[],
) {
  const byShow = new Map(library.map((s) => [s.tmdbId, s])),
    result: Record<string, number> = {};
  for (const entry of anime) {
    const link = mapping.get(entry.id),
      next = entry.nextAiring;
    if (!link?.season || !next) continue;
    const date = new Date(next.airingAt * 1000).toISOString().slice(0, 10);
    const episode = byShow
      .get(link.tmdbId)
      ?.episodes.find(
        (e) =>
          e.seasonNumber === link.season &&
          e.episodeNumber === next.episode + (link.offset ?? 0) &&
          e.airDate === date,
      );
    if (episode) result[String(episode.tmdbId)] = next.airingAt;
  }
  const value = JSON.stringify(result);
  getDatabase()
    .insert(kv)
    .values({ key, value })
    .onConflictDoUpdate({ target: kv.key, set: { value } })
    .run();
}
export function getTrackedAirtimes(): Record<string, number> {
  const row = getDatabase().select({ value: kv.value }).from(kv).where(eq(kv.key, key)).get();
  return row ? airtimes.parse(JSON.parse(row.value)) : {};
}
