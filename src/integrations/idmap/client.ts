import { z } from "zod";
const row = z.object({
  mal_id: z.int().positive().nullish(),
  anilist_id: z.int().positive().nullish(),
  themoviedb_id: z.object({ tv: z.int().positive().nullish() }).nullish(),
  season: z.object({ tmdb: z.int().nullish() }).nullish(),
  episode_offset: z.object({ tmdb: z.int().nullish() }).nullish(),
});
export interface TvMapping {
  tmdbId: number;
  season: number | null;
  offset?: number;
  malId?: number | null;
  // Disputed starts can limit the previous cour, but cannot identify this one.
  disputedStarts?: { season: number | null; offset: number }[];
}
// Some releases have their own TV entry even when the crosswalk groups them under
// a parent or a specials season. Apply a correction only to a matching MAL/AniList pair.
const reviewed = new Map([
  [17080, { mal: 17080, tv: 25891, season: 1 }],
  [21287, { mal: 30549, tv: 25891, season: 2 }],
  [98231, { mal: 34866, tv: 71360, season: 1 }],
  [104461, { mal: 38476, tv: 95213, season: 1 }],
]);
function tvRelease(entry: z.infer<typeof row>) {
  const match = entry.anilist_id && reviewed.get(entry.anilist_id);
  if (!match || match.mal !== entry.mal_id) return entry;
  return {
    ...entry,
    themoviedb_id: { tv: match.tv },
    season: { tmdb: match.season },
    episode_offset: { tmdb: 0 },
  };
}
function hasCoordinates(entry: z.infer<typeof row>) {
  return entry.season?.tmdb != null || entry.episode_offset?.tmdb != null;
}
// Prefer a row that agrees with every stated coordinate. Omission alone
// cannot veto a complete row or manufacture a season and offset combination.
function resolveCoordinates(tmdbId: number, links: z.infer<typeof row>[]): TvMapping {
  // A bare duplicate cannot contest episode one when the TV link states a start.
  const stated = links.filter(hasCoordinates);
  const rows = stated.some((r) => r.anilist_id && r.themoviedb_id?.tv) ? stated : links;
  const starts = rows.map((r) => ({
    season: r.season?.tmdb ?? null,
    offset: r.episode_offset?.tmdb ?? 0,
  }));
  // A named season with no offset starts at episode one. A bare
  // series link without either coordinate says nothing about the start.
  const supported = starts.find(
    (start, index) =>
      rows[index]?.anilist_id &&
      rows[index].themoviedb_id?.tv &&
      rows.every((r) => {
        const season = r.season?.tmdb;
        const offset = r.episode_offset?.tmdb;
        if (season == null) return offset == null || offset === start.offset;
        return season === start.season && (offset ?? 0) === start.offset;
      }),
  );
  if (supported) return { tmdbId, ...supported };
  return { tmdbId, season: null, malId: null, disputedStarts: starts };
}
function catalog(data: Parameters<typeof row.parse>[0]) {
  const entries = z
    .array(row)
    .parse(data)
    .filter((entry) => entry.themoviedb_id?.tv !== 67345) // Live puppetry
    .map(tvRelease);
  const mal = new Map<number, number>();
  const conflicts = new Set<number>();
  for (const entry of entries) {
    const id = entry.mal_id,
      tv = entry.themoviedb_id?.tv;
    if (!id || !tv || conflicts.has(id)) continue;
    if (mal.has(id) && mal.get(id) !== tv) {
      mal.delete(id);
      conflicts.add(id);
    } else mal.set(id, tv);
  }
  // The TV mapping remains usable when only the release-level MAL join is ambiguous.
  const releases = new Map<number, number | null>();
  const owners = new Map<number, number | null>();
  for (const entry of entries) {
    const a = entry.anilist_id,
      m = entry.mal_id;
    if (!a || !m) continue;
    releases.set(a, releases.has(a) && releases.get(a) !== m ? null : m);
    owners.set(m, owners.has(m) && owners.get(m) !== a ? null : a);
  }
  const linked = new Map<number, z.infer<typeof row>[]>();
  for (const entry of entries) {
    if (!entry.anilist_id || !entry.themoviedb_id?.tv) continue;
    const rows = linked.get(entry.anilist_id) ?? [];
    rows.push(entry);
    linked.set(entry.anilist_id, rows);
  }
  // A partial row may contest an existing start, never establish one. Attach
  // its coordinates only to an unambiguous owner and the same TV series.
  for (const entry of entries) {
    const tv = entry.themoviedb_id?.tv;
    if (entry.anilist_id && tv) continue;
    if (!hasCoordinates(entry)) continue;
    const id = entry.anilist_id ?? (entry.mal_id && owners.get(entry.mal_id));
    const rows = id && linked.get(id);
    if (rows && (!tv || tv === rows[0]?.themoviedb_id?.tv)) rows.push(entry);
  }
  const result = new Map<number, TvMapping>();
  const conflictingTv = new Set<number>();
  for (const [id, rows] of linked) {
    const tv = rows[0]?.themoviedb_id?.tv;
    if (!tv) continue;
    if (rows.some((r) => r.themoviedb_id?.tv && r.themoviedb_id.tv !== tv)) {
      conflictingTv.add(id);
      continue;
    }
    const match = releases.get(id);
    const mapping = resolveCoordinates(tv, rows);
    if (!mapping.disputedStarts && match !== undefined)
      mapping.malId = match && owners.get(match) === id && mal.get(match) === tv ? match : null;
    result.set(id, mapping);
  }
  const tvIds = new Set(mal.values());
  for (const mapping of result.values()) tvIds.add(mapping.tmdbId);
  return { mapping: result, tvIds, conflictingTv };
}
// A disputed TV link stays out of the usable index, but counts as a conflict in audits.
export function inspectIdMap(data: Parameters<typeof row.parse>[0]) {
  const { mapping, conflictingTv } = catalog(data);
  return { mapping, conflictingTv };
}
export function buildIdMap(data: Parameters<typeof row.parse>[0]) {
  return catalog(data).mapping;
}
const day = 86400000;
let lastVerified: { until: number; data: ReturnType<typeof catalog> } | undefined;
let cache: { until: number; load: Promise<ReturnType<typeof catalog>> } | undefined;
function loadCatalog() {
  if (cache && cache.until > Date.now()) return cache.load;
  const load = fetch(
    "https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json",
    { signal: AbortSignal.timeout(12000) },
  )
    .then(async (res) => {
      if (!res.ok) throw new Error("The anime ID map returned HTTP " + String(res.status) + ".");
      const data = catalog(await res.json());
      lastVerified = { until: Date.now() + 2 * day, data };
      return data;
    })
    .catch(() => {
      cache = undefined;
      if (!lastVerified || lastVerified.until <= Date.now())
        throw new Error("Anime verification is unavailable. Try again later.");
      console.warn(
        "Anime catalog refresh unavailable. Using the last verified mapping for up to 24 additional hours.",
      );
      cache = {
        until: Math.min(lastVerified.until, Date.now() + 60000),
        load: Promise.resolve(lastVerified.data),
      };
      return lastVerified.data;
    });
  cache = { until: Date.now() + day, load };
  return load;
}

// Action handlers can check for a completed refresh inside a synchronous transaction.
function latestCatalog() {
  return lastVerified && lastVerified.until > Date.now() ? lastVerified.data : undefined;
}
export function latestVerifiedIdMap(): ReadonlyMap<number, TvMapping> | undefined {
  return latestCatalog()?.mapping;
}
export function isVerifiedAnime(tmdbId: number) {
  return latestCatalog()?.tvIds.has(tmdbId) ?? false;
}

export async function loadIdMap() {
  return (await loadCatalog()).mapping;
}
export async function animeTvIds(): Promise<ReadonlySet<number>> {
  return (await loadCatalog()).tvIds;
}
export async function requireAnime(tmdbId: number) {
  if (!(await animeTvIds()).has(tmdbId))
    throw new Error("This series has no confirmed anime match.");
}
