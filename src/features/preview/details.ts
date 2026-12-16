import { tmdbImageUrl } from "../../integrations/tmdb/image";
import { requireAnime } from "../../integrations/idmap/client";
import { getTVDetails, seriesTrailer, tmdbAvailability } from "../../integrations/tmdb/client";
import { ConfigurationError } from "../../lib/errors";
import { getShow } from "../show/library";

export async function seriesDetails(id: number, source: "search" | "discover" = "discover") {
  if (tmdbAvailability() === "tmdb-missing")
    throw new ConfigurationError("This preview needs a TMDB read token.");
  await requireAnime(id);
  const show = source === "search" ? await getTVDetails(id, "videos") : await getTVDetails(id);
  const trailer = source === "search" && seriesTrailer(show);
  const regular = show.seasons.filter((s) => s.season_number > 0);
  const seasonCounts = regular
    .map(({ season_number, episode_count }) => ({ season: season_number, episodes: episode_count }))
    .sort((a, b) => a.season - b.season);
  return {
    title: show.name,
    original: show.original_name,
    overview: show.overview,
    genres: show.genres.map((g) => g.name),
    status: show.status,
    poster: show.poster_path ? tmdbImageUrl("w500", show.poster_path) : null,
    backdrop: show.backdrop_path ? tmdbImageUrl("w780", show.backdrop_path) : null,
    year: show.first_air_date?.slice(0, 4) ?? null,
    ...(trailer ? { seriesTrailer: trailer } : {}),
    seasons: regular.length,
    ...(seasonCounts.length ? { seasonCounts } : {}),
    episodes: regular.reduce((sum, s) => sum + s.episode_count, 0),
    inLibrary: getShow(id) !== null,
  };
}
export type Details = Awaited<ReturnType<typeof seriesDetails>>;
