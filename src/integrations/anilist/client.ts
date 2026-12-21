import { z } from "zod";
import { mediaSchema, type Anime } from "./media";
const fields = `id idMal title {english romaji} genres tags{name rank isMediaSpoiler isGeneralSpoiler} studios(isMain:true){nodes{id name}} source format episodes averageScore popularity status startDate{year month day} coverImage{extraLarge} bannerImage trailer{id site} externalLinks{site type} nextAiringEpisode{airingAt episode} relations{edges{relationType node{id}}}`;
const lineupQuery = `query Season($season:MediaSeason!,$year:Int!,$page:Int!){Page(page:$page,perPage:50){pageInfo{hasNextPage} media(type:ANIME,isAdult:false,format_in:[TV,TV_SHORT,ONA],season:$season,seasonYear:$year,sort:POPULARITY_DESC){${fields} staff(sort:RELEVANCE,perPage:12){edges{role node{id}}}}}}`;
const showsQuery = `query Library($ids:[Int!]!){Page(perPage:50){media(type:ANIME,isAdult:false,format_in:[TV,TV_SHORT,ONA],id_in:$ids){${fields} recommendations(sort:RATING_DESC,perPage:8){nodes{rating mediaRecommendation{id}}}}}}`;
const response = z.object({
  data: z.object({
    Page: z.object({
      media: z.array(mediaSchema),
      pageInfo: z.object({ hasNextPage: z.boolean() }).optional(),
    }),
  }),
});
export function parseLineup(data: Parameters<typeof response.parse>[0]) {
  return response.parse(data).data.Page;
}
const seasonNames = ["WINTER", "SPRING", "SUMMER", "FALL"] as const;
interface Season {
  name: (typeof seasonNames)[number];
  year: number;
}
export function calendarSeasons(date: Date): [Season, Season] {
  const q = Math.floor(date.getUTCMonth() / 3),
    year = date.getUTCFullYear();
  return [
    { name: seasonNames[q] ?? "WINTER", year },
    { name: seasonNames[(q + 1) % 4] ?? "WINTER", year: q === 3 ? year + 1 : year },
  ];
}
// Keep receipt times off serialized catalog rows. Overlapping loads of one ID
// can return identical scores at different times.
const observedScores = new WeakMap<Anime, { id: number; quality: number; at: number }>();
export function scoreObservedAt(anime: Anime): number | undefined {
  const score = observedScores.get(anime);
  return score?.id === anime.id && score.quality === anime.quality ? score.at : undefined;
}

export function aniListEnabled() {
  return process.env.ANILIST_ENABLED === "1";
}

export function requireAniList() {
  if (!aniListEnabled()) throw new Error("AniList is off for this installation.");
}

async function request(query: string, variables: Record<string, string | number | number[]>) {
  requireAniList();
  const res = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok)
    throw new Error("AniList returned HTTP " + String(res.status) + ". Try Discover again later.");
  const page = parseLineup(await res.json());
  const at = Date.now();
  for (const anime of page.media) {
    const { id, quality } = anime;
    if (quality > 0) observedScores.set(anime, { id, quality, at });
  }
  return page;
}
interface CachedPage {
  expires: number;
  value: Promise<Anime[]>;
  media?: Anime[];
  conflicts: Set<number>;
}
const cached = new Map<string, CachedPage>();
function sameRelease(a: Anime, b: Anime) {
  return (
    a.idMal === b.idMal &&
    a.format === b.format &&
    a.originalTitle === b.originalTitle &&
    a.title === b.title &&
    a.date.year === b.date.year &&
    a.date.month === b.date.month &&
    a.date.day === b.date.day
  );
}

// A preview can reference an existing public edition, never trigger a new AniList query.
export function cachedAnime(id: number) {
  let seen: Anime | null = null;
  for (const page of cached.values()) {
    if (!page.media || page.expires <= Date.now()) continue;
    if (page.conflicts.has(id)) return null;
    for (const record of page.media) {
      if (record.id !== id) continue;
      if (seen && !sameRelease(seen, record)) return null;
      seen = record;
    }
  }
  return seen;
}
function cachedRequest(key: string, load: (conflicts: Set<number>) => Promise<Anime[]>) {
  const now = Date.now();
  for (const [k, entry] of cached) if (entry.expires <= now) cached.delete(k);
  const stored = cached.get(key);
  if (stored) return stored.value;
  const conflicts = new Set<number>();
  const value = load(conflicts);
  const page: CachedPage = { expires: now + 3600000, value, conflicts };
  void value.then(
    (media) => {
      page.media = media;
    },
    () => {
      if (cached.get(key) === page) cached.delete(key);
    },
  );
  cached.set(key, page);
  return value;
}
export function seasonalLineup(season: Season) {
  return cachedRequest(season.name + String(season.year), async (conflicts) => {
    const records = new Map<number, Anime>();
    for (let page = 1; ; page++) {
      const result = await request(lineupQuery, { season: season.name, year: season.year, page });
      const previous = records.size;
      for (const anime of result.media) {
        const prior = records.get(anime.id);
        // Keep the latest catalog row, but withhold ambiguous ratings until this page expires.
        if (prior && !sameRelease(prior, anime)) conflicts.add(anime.id);
        records.set(anime.id, anime);
      }
      if (!result.pageInfo) throw new Error("AniList omitted seasonal pagination.");
      if (!result.pageInfo.hasNextPage) return [...records.values()];
      if (previous === records.size) throw new Error("AniList repeated a seasonal page.");
    }
  });
}
const parallel = 3;
let active = 0;
const waiting: (() => void)[] = [];
// Share the library request budget across overlapping editions, including failed lookups.
async function libraryPage(ids: number[]) {
  if (active < parallel) active++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return (await request(showsQuery, { ids })).media;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}
export async function animeByIds(ids: readonly number[]) {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const pageSize = 50;
  const pages: Anime[][] = [];
  let cursor = 0;
  // Free slots can start the next page immediately. Store results by request
  // position so a slow page never changes the order of recommendation evidence.
  async function worker() {
    while (cursor < sorted.length) {
      const offset = cursor;
      cursor += pageSize;
      const batch = sorted.slice(offset, offset + pageSize);
      try {
        pages[offset / pageSize] = await cachedRequest("ids:" + batch.join(","), () =>
          libraryPage(batch),
        );
      } catch (error) {
        cursor = sorted.length;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: parallel }, worker));
  return pages.flat();
}
