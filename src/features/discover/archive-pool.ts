import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";

const pageSize = 50;
const exploration = 12;
const firstMonday = Date.UTC(1970, 0, 5);

export function firstEntries(
  mapping: ReadonlyMap<number, TvMapping>,
  excluded: ReadonlySet<number>,
) {
  const entries = new Map<number, number | null>();
  for (const [id, link] of mapping) {
    const { tmdbId, disputedStarts } = link;
    if (excluded.has(tmdbId)) continue;
    // An uncertain listing can contest episode one without establishing a start.
    const possible = (disputedStarts ?? [link]).some(
      ({ season, offset }) => (season === 1 || season === null) && (offset ?? 0) === 0,
    );
    if (!possible) continue;
    const unique = link.season === 1 && !disputedStarts && !entries.has(tmdbId);
    entries.set(tmdbId, unique ? id : null);
  }
  return entries;
}

// Space tied choices evenly across the ID range. Shift every position by one
// on Monday UTC so every entry gets equal turns even when the pool divides unevenly.
function sample(ids: number[], slots: number, week: number) {
  if (!slots) return [];
  ids.sort((a, b) => a - b);
  if (ids.length <= slots) return ids;
  const selected: number[] = [];
  for (let i = 0; i < slots; i++) {
    const start = Math.floor((i * ids.length) / slots);
    const id = ids.at((start + week) % ids.length);
    if (id === undefined) throw Error("Missing archive candidate");
    selected.push(id);
  }
  return selected;
}

export function archiveIds(
  mapping: ReadonlyMap<number, TvMapping>,
  connections: ReadonlyMap<number, number>,
  excluded: ReadonlySet<number>,
  now: Date,
): number[] {
  const groups = new Map<number, number[]>();
  for (const id of firstEntries(mapping, excluded).values()) {
    if (id === null) continue;
    const count = connections.get(id) ?? 0;
    const group = groups.get(count) ?? [];
    group.push(id);
    groups.set(count, group);
  }
  const week = Math.floor((now.getTime() - firstMonday) / (7 * 86400000));
  const reserve = Math.min(exploration, groups.get(0)?.length ?? 0);
  const selected: number[] = [];
  for (const [count, ids] of [...groups].sort(([a], [b]) => b - a)) {
    const limit = count > 0 ? pageSize - reserve : pageSize;
    selected.push(...sample(ids, limit - selected.length, week));
  }
  return selected;
}

function premierePeriod({ year, month, day }: Anime["date"], now: Date) {
  if (year === null || year <= 0 || (year === now.getUTCFullYear() && month === null))
    return "date";
  // A missing month can only prove eligibility when the entire year is past.
  const start = new Date(0);
  const monthIndex = (month ?? 12) - 1;
  const firstDay = day ?? 1;
  start.setUTCFullYear(year, monthIndex, firstDay);
  if (
    start.getUTCFullYear() !== year ||
    start.getUTCMonth() !== monthIndex ||
    start.getUTCDate() !== firstDay
  )
    return "date";
  return start.getTime() < quarterStart(now) ? "eligible" : "later";
}

export function quarterStart(now: Date) {
  return Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3);
}

export function archiveStatus(anime: Anime, now: Date) {
  if (anime.prequels.length) return "prequel";
  if (!["TV", "TV_SHORT", "ONA"].includes(anime.format ?? "")) return "format";
  if (!["FINISHED", "RELEASING", "HIATUS"].includes(anime.status ?? "")) return "status";
  return premierePeriod(anime.date, now);
}

export function isPastEntry(anime: Anime, now: Date): boolean {
  return archiveStatus(anime, now) === "eligible";
}
