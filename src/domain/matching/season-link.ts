interface Airing {
  number: number | null;
  date: string | null;
}

interface CatalogEpisode extends Airing {
  id: number;
  season: number;
  number: number;
}

interface SeasonLink {
  season: number;
  offset: number;
}

const threeDays = 3 * 86_400_000;

export function inferSeason(source: readonly Airing[], episodes: readonly CatalogEpisode[]) {
  const candidates = new Map<string, { link: SeasonLink; confirmed: Set<number> }>();
  for (const airing of source) {
    if (!airing.date || !airing.number) continue;
    const date = Date.parse(airing.date);
    for (const episode of episodes) {
      if (!episode.date || episode.season === 0) continue;
      const distance = Math.abs(date - Date.parse(episode.date));
      if (!Number.isFinite(distance) || distance > threeDays) continue;
      const link = { season: episode.season, offset: episode.number - airing.number };
      const key = JSON.stringify(link);
      const candidate = candidates.get(key) ?? { link, confirmed: new Set<number>() };
      candidate.confirmed.add(airing.number);
      candidates.set(key, candidate);
    }
  }
  const verified = [...candidates.values()].filter(({ confirmed }) => confirmed.size >= 2);
  return verified.length === 1 ? (verified[0]?.link ?? null) : null;
}

export function resolveEpisode(
  number: number | null,
  link: SeasonLink | null,
  episodes: readonly CatalogEpisode[],
) {
  if (!number || !link) return null;
  return (
    episodes.find((e) => e.season === link.season && e.number === number + link.offset)?.id ?? null
  );
}
