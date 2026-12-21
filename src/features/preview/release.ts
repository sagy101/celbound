import { rankingQuality } from "../../domain/recommend/quality";
import { recentRating, rememberRating, type ScoreCutoff } from "./ranking-scores";
import { createHash } from "node:crypto";
import { z } from "zod";
import { cachedAnime } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import { latestVerifiedIdMap, loadIdMap, type TvMapping } from "../../integrations/idmap/client";
import { interval } from "../research/store.server";
import { recordMal } from "../research/providers.server";
import { ratingFor, type RatingObservation, type Release } from "../../integrations/mal/client";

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

export function sectionRatingKey(key: string, section: "seasonal" | "archive") {
  return createHash("sha256")
    .update(section + "/" + key)
    .digest("hex");
}

// Ranking never requests a score. Recheck both the offered and current edition
// before using a prior observation, including when an older tab refreshed it.
export function rankingSignals(
  anime: Anime,
  mapping: TvMapping | undefined,
  section: "seasonal" | "archive",
  cutoff?: ScoreCutoff,
) {
  if (!cutoff || !process.env.MAL_CLIENT_ID?.trim()) return;
  const entry = recentRating(anime.id, cutoff);
  if (!entry) return;
  const match = releaseMatch(anime, mapping);
  if (match.kind !== "candidate" || sectionRatingKey(match.key, section) !== entry.key) return;
  const latest = cachedAnime(anime.id);
  if (!latest) return;
  const current = releaseMatch(latest, latestVerifiedIdMap()?.get(anime.id));
  if (current.kind !== "candidate" || current.key !== match.key) return;
  const { mean, votes } = entry.score;
  return { rankingQuality: rankingQuality(mean, votes), rankingMal: entry.score };
}

export async function releaseRating(animeId: number, tmdbId: number, ratingKey: string) {
  if (!process.env.MAL_CLIENT_ID?.trim() || !cachedAnime(animeId)) return null;
  const expected = interval("providers");
  await loadIdMap();
  function current() {
    const mapping = latestVerifiedIdMap()?.get(animeId);
    if (mapping?.tmdbId !== tmdbId) return null;
    const anime = cachedAnime(animeId);
    if (!anime) return null;
    const match = releaseMatch(anime, mapping);
    if (match.kind !== "candidate") return null;
    // Older cards share one key across both sections. Keep their ratings
    // available for display without attributing a research observation.
    if (match.key === ratingKey) return { release: match.release, section: null };
    for (const section of ["seasonal", "archive"] as const)
      if (sectionRatingKey(match.key, section) === ratingKey)
        return { release: match.release, section };
    return null;
  }
  const match = current();
  if (!match) return null;
  const { release, section } = match;
  // Consent can change while the mapping refreshes. Only the originating
  // request may ask for the optional synopsis, never a later shared read.
  const includeSynopsis =
    expected !== null &&
    section !== null &&
    interval("providers") === expected &&
    (section !== "archive" || interval("archive") === expected);
  let observed: RatingObservation | undefined;
  function capture(item: RatingObservation) {
    observed = item;
  }
  const rating = await ratingFor(release, includeSynopsis ? capture : undefined);
  // Either the crosswalk or the anime listing can change while MAL is responding.
  if (!current()) return null;
  // A joined reader can display the result but cannot carry an earlier
  // interval's score into a new research ballot. Only the initiator observes it.
  if (section && interval("providers") === expected && (!rating || !includeSynopsis || observed))
    rememberRating(animeId, ratingKey, rating, expected);
  if (observed && section) recordMal(release, animeId, tmdbId, section, observed, expected);
  return rating;
}
