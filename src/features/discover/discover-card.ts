import { animeThemes } from "./themes";
import { releaseMatch, sectionRatingKey } from "../preview/release";
import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import type { DiscoverCard } from "./types";

const monthFormat = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
function premiere(d: Anime["date"]) {
  if (!d.year) return null;
  if (!d.month) return String(d.year);
  const month = monthFormat.format(new Date(Date.UTC(d.year, d.month - 1, 1)));
  return (d.day ? String(d.day) + " " : "") + month + " " + String(d.year);
}

export function discoverCard(
  anime: Anime,
  mapped: TvMapping,
  inLibrary: boolean,
  section: "seasonal" | "archive" = "seasonal",
): DiscoverCard {
  const match = process.env.MAL_CLIENT_ID?.trim() ? releaseMatch(anime, mapped) : null;
  return {
    id: anime.id,
    tmdbId: mapped.tmdbId,
    title: anime.title,
    poster: anime.poster,
    banner: anime.banner,
    trailer: anime.trailer,
    services: anime.services,
    genres: anime.genres,
    ...(anime.nudity ? { nudity: true as const } : {}),
    ...(section === "seasonal" && { themes: animeThemes(anime.genres, anime.safeTags) }),
    premiere: premiere(anime.date),
    score: anime.quality || null,
    ...(match?.kind === "candidate" ? { ratingKey: sectionRatingKey(match.key, section) } : {}),
    why: "",
    wildcard: false,
    inLibrary,
  };
}
