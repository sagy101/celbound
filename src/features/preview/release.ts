import { createHash } from "node:crypto";
import { z } from "zod";
import { cachedAnime } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import { latestVerifiedIdMap, loadIdMap, type TvMapping } from "../../integrations/idmap/client";
import { ratingFor, type Release } from "../../integrations/mal/client";

type Match =
  { kind: "missing" | "conflict" } | { kind: "candidate"; release: Release; key: string };
export function releaseMatch(anime: Anime, mapping: TvMapping | undefined): Match {
  const { year, month, day } = anime.date;
  if (
    !mapping ||
    !anime.idMal ||
    mapping.malId === undefined ||
    !year ||
    !month ||
    !day ||
    !anime.format
  )
    return { kind: "missing" };
  const date = [String(year), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join(
    "-",
  );
  if (
    mapping.malId !== anime.idMal ||
    (mapping.season !== null && mapping.season <= 0) ||
    !["TV", "TV_SHORT", "ONA"].includes(anime.format) ||
    !z.iso.date().safeParse(date).success
  )
    return { kind: "conflict" };
  const release: Release = {
    id: anime.idMal,
    title: anime.title,
    originalTitle: anime.originalTitle,
    date,
    mediaType: anime.format === "ONA" ? "ona" : "tv",
  };
  // A correction can keep both catalog IDs while changing the edition under an open card.
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        anime.id,
        anime.format,
        mapping.tmdbId,
        mapping.season,
        mapping.offset ?? 0,
        release,
      ]),
    )
    .digest("hex");
  return { kind: "candidate", release, key };
}

export async function releaseRating(animeId: number, tmdbId: number, ratingKey: string) {
  if (!process.env.MAL_CLIENT_ID?.trim() || !cachedAnime(animeId)) return null;
  await loadIdMap();
  function current() {
    const mapping = latestVerifiedIdMap()?.get(animeId);
    if (mapping?.tmdbId !== tmdbId) return null;
    const anime = cachedAnime(animeId);
    if (!anime) return null;
    const match = releaseMatch(anime, mapping);
    return match.kind === "candidate" && match.key === ratingKey ? match.release : null;
  }
  const release = current();
  if (!release) return null;
  const rating = await ratingFor(release);
  // Either the crosswalk or the anime listing can change while MAL is responding.
  return rating && current() ? rating : null;
}
