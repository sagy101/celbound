import type { z } from "zod";
import { readBoundedJson } from "../../lib/bounded-json";
import type { PlaybackTarget } from "../../lib/cinema";
import { ConfigurationError } from "../../lib/errors";
import {
  countryCode,
  entitySchema,
  playbackSeriesSchema,
  playbackSeasonSchema,
  imdbResultsSchema,
  providersSchema,
  regionsSchema,
  searchSchema,
  seasonIndexSchema,
  seasonSchema,
  showSchema,
  tvProvidersSchema,
} from "./schemas";

function readToken() {
  return process.env.TMDB_API_TOKEN?.trim();
}

export function tmdbConfigured() {
  return Boolean(readToken());
}

export function tmdbAvailability(): "tmdb-configured" | "tmdb-missing" {
  return tmdbConfigured() ? "tmdb-configured" : "tmdb-missing";
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  options?: { query?: string; signal?: AbortSignal },
) {
  const token = readToken();
  if (!token)
    throw new ConfigurationError(
      "Set TMDB_API_TOKEN to a TMDB API read access token to search or download TV metadata.",
    );
  const url = new URL("https://api.themoviedb.org/3/" + path);
  if (options?.query !== undefined) url.searchParams.set("query", options.query);
  options?.signal?.throwIfAborted();
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    signal: options?.signal ?? AbortSignal.timeout(15000),
    ...(options?.signal && { redirect: "error" }),
  });
  if (options?.signal) return readBoundedJson(response, schema);
  if (!response.ok)
    throw new Error("TMDB returned HTTP " + response.status.toString() + " for " + path);
  return schema.parse(await response.json());
}
export function searchTV(query: string) {
  return request("search/tv", searchSchema, { query });
}
export function getWatchProviders(id: number) {
  return request("tv/" + id.toString() + "/watch/providers", providersSchema);
}
export async function getSeriesEntity(id: number) {
  const item = await request("tv/" + String(id) + "/external_ids", entitySchema);
  if (item.id !== id) throw Error("TMDB returned a different series.");
  return item.wikidata_id;
}
function pointsToShow(links: z.infer<typeof imdbResultsSchema>, id: number) {
  return (
    links.tv_results.length === 1 &&
    links.tv_results[0]?.id === id &&
    !links.movie_results.length &&
    !links.tv_episode_results.length &&
    !links.tv_season_results?.length
  );
}

function mappedEpisode(
  listing: z.infer<typeof playbackSeasonSchema>,
  seasonId: number,
  target: PlaybackTarget,
) {
  if (listing.id !== seasonId || listing.season_number !== target.season) return null;
  const rows = listing.episodes.filter(
    (e) => e.id === target.episodeId || e.episode_number === target.episode,
  );
  const [episode] = rows;
  return rows.length === 1 &&
    episode?.season_number === target.season &&
    episode.id === target.episodeId &&
    episode.episode_number === target.episode
    ? episode
    : null;
}

// The external ID must point back to exactly this show. Recheck episode
// positions against the live season before constructing a series video ID.
export async function getPlaybackSeries(target: PlaybackTarget, signal: AbortSignal) {
  const path = "tv/" + String(target.showId);
  const show = await request(path + "?append_to_response=external_ids", playbackSeriesSchema, {
    signal,
  });
  const ids = show.external_ids;
  const season = uniqueSeason(show.seasons, target.season);
  if (
    show.id !== target.showId ||
    (ids.id !== undefined && ids.id !== show.id) ||
    !ids.imdb_id ||
    !season ||
    !show.first_air_date
  )
    return null;
  const links = await request(
    "find/" + ids.imdb_id + "?external_source=imdb_id",
    imdbResultsSchema,
    { signal },
  );
  if (!pointsToShow(links, show.id)) return null;
  const listing = await request(path + "/season/" + String(target.season), playbackSeasonSchema, {
    signal,
  });
  const episode = mappedEpisode(listing, season.id, target);
  if (!episode) return null;
  return {
    imdb: ids.imdb_id,
    names: [show.name, show.original_name],
    year: show.first_air_date.slice(0, 4),
    ...(episode.name ? { episodeTitle: episode.name } : {}),
  };
}
export function getWatchRegions() {
  return request("watch/providers/regions", regionsSchema);
}
export function getTVProviders(country: string) {
  return request(
    "watch/providers/tv?watch_region=" + countryCode.parse(country),
    tvProvidersSchema,
  );
}
async function readShow<T extends { id: number }>(
  id: number,
  schema: z.ZodType<T>,
  append?: "videos",
) {
  const path = "tv/" + id.toString() + (append ? "?append_to_response=videos" : "");
  const show = await request(path, schema);
  if (show.id !== id) throw new Error("TMDB returned a different series.");
  return show;
}
export async function getTVDetails(id: number, append?: "videos") {
  const show = await readShow(id, showSchema, append);
  // Facts, progress selection and episode downloads all address seasons by number.
  const numbers = show.seasons.map((season) => season.season_number);
  if (new Set(numbers).size !== numbers.length)
    throw new Error("TMDB returned a duplicate season.");
  return show;
}
function uniqueSeason(seasons: z.infer<typeof seasonIndexSchema>["seasons"], season: number) {
  const matches = seasons.filter((s) => s.season_number === season);
  const [target] = matches;
  if (
    !target ||
    matches.length !== 1 ||
    seasons.some((s) => s.id === target.id && s.season_number !== season)
  )
    return;
  return target;
}
export async function getSeasonWatchProviders(id: number, season: number) {
  const { id: seriesId, seasons } = await readShow(id, seasonIndexSchema);
  const target = uniqueSeason(seasons, season);
  if (!target) throw new Error("TMDB did not identify a unique season.");
  const providers = await request(
    `tv/${id.toString()}/season/${season.toString()}/watch/providers`,
    providersSchema,
  );
  if (providers.id !== target.id) throw new Error("TMDB returned offers for a different season.");
  // The offers belong to this season. Their regional guide belongs to the verified series.
  return { id: seriesId, results: providers.results };
}
// TMDB mixes subsequent releases into a series feed. Limit Search to promotion
// available by the series premiere and exclude edition-specific titles.
const editionLabel =
  /\b(?:season|part|cour|episode|arc|movie|film|special|finale|sequel|chapter|ova)(?!\p{L})|\b(?:s|pt\.?)\s*\d|期|クール|シーズン|劇場版|映画|第\s*[\d〇零一二三四五六七八九十百]+\s*章/iu;
export function seriesTrailer(show: z.infer<typeof showSchema>) {
  const { videos, first_air_date } = show;
  if (!videos || !first_air_date || (videos.id !== undefined && videos.id !== show.id)) return;
  const clip = videos.results.find(
    (entry) =>
      entry &&
      entry.published_at.slice(0, 10) <= first_air_date &&
      !editionLabel.test(entry.name.normalize("NFKC")),
  );
  return clip ? "https://www.youtube.com/watch?v=" + clip.key : undefined;
}
function showMetadata(show: z.infer<typeof showSchema>) {
  return {
    tmdbId: show.id,
    name: show.name,
    originalName: show.original_name,
    overview: show.overview,
    posterPath: show.poster_path,
    backdropPath: show.backdrop_path,
    tmdbStatus: show.status,
    firstAirDate: show.first_air_date,
    genres: show.genres.map((g) => g.name),
    networks: show.networks.map((n) => n.name),
  };
}

// Validate identity as well as individual fields before accepting an upstream catalog.
async function downloadSeason(showId: number, seasonNumber: number, seenIds: Set<number>) {
  const season = await request(
    `tv/${showId.toString()}/season/${seasonNumber.toString()}`,
    seasonSchema,
  );
  if (season.season_number !== seasonNumber) throw new Error("TMDB returned a different season.");
  const positions = new Set<number>();
  return season.episodes.map((episode) => {
    if (
      episode.season_number !== seasonNumber ||
      positions.has(episode.episode_number) ||
      seenIds.has(episode.id)
    )
      throw new Error("TMDB returned inconsistent episode coordinates.");
    seenIds.add(episode.id);
    positions.add(episode.episode_number);
    return {
      tmdbId: episode.id,
      showId,
      seasonNumber,
      episodeNumber: episode.episode_number,
      name: episode.name,
      airDate: episode.air_date,
      runtime: episode.runtime,
      stillPath: episode.still_path,
    };
  });
}
export async function downloadShow(id: number) {
  const show = await getTVDetails(id);
  const audience = {
    observedAt: Date.now(),
    score: show.vote_average ?? null,
    votes: show.vote_count ?? null,
  };
  const ids = new Set<number>();
  const episodes = [];
  // Serialize season downloads to bound upstream load for long-running shows.
  for (const { season_number: seasonNumber } of show.seasons) {
    const rows = await downloadSeason(id, seasonNumber, ids);
    for (const row of rows) episodes.push(row);
  }
  return { show: showMetadata(show), episodes, audience };
}
