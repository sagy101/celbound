import { aniListEnabled, animeByIds, cachedAnime } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import { latestVerifiedIdMap, loadIdMap, type TvMapping } from "../../integrations/idmap/client";
import { ratingFor, type Rating } from "../../integrations/mal/client";
import { matchesEdition } from "../../integrations/mal/edition-title";
import { releaseMatch } from "../preview/release";
import { getShow } from "./library";
import type { LibraryShow } from "./types";

export interface ShowEdition {
  rating: Rating | null;
  score: number | null;
  nudity: boolean;
}

// A season header cannot represent just one cour or choose between disputed starts.
function editionFor(tmdbId: number, season: number, links: ReadonlyMap<number, TvMapping>) {
  let match: { id: number; mapping: TvMapping } | undefined;
  let regular = 0;
  for (const [id, mapping] of links) {
    if (mapping.tmdbId !== tmdbId || mapping.season === 0) continue;
    regular++;
    if (mapping.disputedStarts?.some((start) => start.season === null || start.season === season))
      return;
    if (mapping.season !== null && mapping.season !== season) continue;
    if (match || mapping.disputedStarts || mapping.offset) return;
    match = { id, mapping };
  }
  if (match?.mapping.season === null && (regular !== 1 || season !== 1)) return;
  return match;
}

// A library can corroborate an unnumbered link against its own season and premiere.
function samePremiere(show: LibraryShow, anime: Anime) {
  const { year, month, day } = anime.date;
  if (!year || !month || !day || !show.firstAirDate) return false;
  const date = [String(year), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join(
    "-",
  );
  return (
    show.firstAirDate === date &&
    matchesEdition([show.name, show.originalName], [anime.title, anime.originalTitle], "")
  );
}

export async function showEdition(tmdbId: number, season: number): Promise<ShowEdition | null> {
  if (!aniListEnabled() || season <= 0) return null;
  const show = getShow(tmdbId);
  if (!show?.episodes.some((e) => e.seasonNumber === season)) return null;
  return lookup(tmdbId, season, show);
}

// An untracked search result represents the start of a series. No account
// history or progress may steer this lookup to a later season.
export async function searchEdition(tmdbId: number): Promise<ShowEdition | null> {
  if (!aniListEnabled()) return null;
  return lookup(tmdbId, 1);
}

async function lookup(
  tmdbId: number,
  season: number,
  show?: LibraryShow,
): Promise<ShowEdition | null> {
  const links = await loadIdMap();
  const selected = editionFor(tmdbId, season, links);
  if (!selected) return null;
  const { id, mapping } = selected;
  if (mapping.season === null && show?.episodes.some((e) => e.seasonNumber > 1)) return null;
  if (!cachedAnime(id)) await animeByIds([id]);
  const anime = cachedAnime(id);
  if (
    !anime ||
    latestVerifiedIdMap() !== links ||
    (show && mapping.season === null && !samePremiere(show, anime))
  )
    return null;
  const match = releaseMatch(anime, mapping);
  // Neither surface requests a synopsis or writes a Discover observation.
  const rating = match.kind === "candidate" ? await ratingFor(match.release) : null;
  if (latestVerifiedIdMap() !== links || cachedAnime(id) !== anime) return null;
  return {
    rating,
    score: anime.quality > 0 && anime.quality <= 100 ? anime.quality : null,
    nudity: anime.nudity === true,
  };
}
