// An observed selector can guide a lookup. The landing page must still confirm the episode.
function inspect(value: string, base?: string) {
  const url = URL.parse(value, base);
  if (
    !url ||
    (base !== undefined && url.origin !== URL.parse(base)?.origin) ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    value.startsWith("#")
  )
    return null;

  let episode: number | undefined;
  let hasEpisode = false;
  let season: number | undefined;
  let language = false;
  for (const [key, item] of url.searchParams) {
    if (!/^[a-z0-9_-]{1,64}$/i.test(item)) return null;
    if (/^(?:episode|ep|e)$/i.test(key)) {
      if (hasEpisode) return null;
      hasEpisode = true;
      if (/^\d{1,5}$/.test(item) && Number(item) > 0) episode = Number(item);
      else if (!/^[a-z]/i.test(item)) return null;
    } else if (/^(?:season|s)$/i.test(key)) {
      if (season !== undefined || !/^\d{1,4}$/.test(item)) return null;
      season = Number(item);
    } else if (/^(?:lang|audio)$/i.test(key)) {
      if (language || !/^(?:sub|dub)$/.test(item)) return null;
      language = true;
    } else if (!/^(?:id|show|series|v|video|title|p|watch|sid|eid)$/i.test(key)) return null;
  }
  if (language && episode === undefined) return null;
  return { href: url.href, episode, season };
}

export function safeLink(value: string, base: string): string | null {
  return inspect(value, base)?.href ?? null;
}

export function episodeSelector(href: string): number | undefined {
  return inspect(href)?.episode;
}

export function conflictingSelector(
  href: string,
  requested: { season?: number | undefined; episode?: number | undefined },
) {
  const params = inspect(href);
  return (
    !params ||
    (params.season !== undefined && params.season !== requested.season) ||
    (params.episode !== undefined && params.episode !== requested.episode)
  );
}
