import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { scoreObservedAt } from "../../integrations/anilist/client";
import type { Anime } from "../../integrations/anilist/media";
import { matchRating, type ratingDetails, type Release } from "../../integrations/mal/client";
import type { downloadShow } from "../../integrations/tmdb/client";
import {
  providerEvent,
  providerSynopsis,
  providerTitle,
  type ProviderEvent,
} from "./provider-event";
import { record } from "./store.server";

function title(value?: string | null) {
  return providerTitle.safeParse(value).data ?? null;
}

// A single release can have a different age at each exposure.
function premiere({ year, month, day }: Anime["date"]) {
  if (year === null) return null;
  let date = String(year).padStart(4, "0");
  if (month === null) return date;
  date += "-" + String(month).padStart(2, "0");
  return day === null ? date : date + "-" + String(day).padStart(2, "0");
}

function releaseEvidence(row: Anime) {
  return { releaseDate: premiere(row.date), ...(row.traits ? { traits: row.traits } : {}) };
}

export function recordSeasonal(
  issue: string,
  catalog: Anime[],
  observedAt: number,
  expected: string | null,
) {
  return record(
    "providers",
    () => {
      const distinct = [...new Map(catalog.map((row) => [row.id, row])).values()];
      const candidates = distinct.slice(0, 500).map((row) => {
        const score = row.quality > 0 && row.quality <= 100 ? row.quality : null;
        return {
          animeId: row.id,
          ...releaseEvidence(row),
          title: title(row.title),
          originalTitle: title(row.originalTitle),
          synopsis: null,
          score,
          scoreObservedAt: score === null ? null : (scoreObservedAt(row) ?? null),
          votes: null,
          popularity:
            Number.isSafeInteger(row.popularity) && row.popularity >= 0 ? row.popularity : null,
        };
      });
      return {
        kind: "provider",
        provider: "anilist",
        issue,
        observedAt,
        candidates,
        omitted: distinct.length - candidates.length,
      };
    },
    expected,
  );
}

export function recordArchiveDetails(issue: string, catalog: Anime[], expected: string) {
  return record(
    "providers",
    () => ({
      kind: "provider",
      provider: "anilist-archive",
      section: "archive",
      issue,
      observedAt: Date.now(),
      candidates: catalog.map((row) => ({ animeId: row.id, ...releaseEvidence(row) })),
    }),
    expected,
  );
}

type Details = Extract<ProviderEvent, { provider: "tmdb" | "mal" }>;
const observation = z.object({ payload: providerEvent });
// Coalesce repeated reads only within a short window. No persistent side index or full history scan.
function changed(row: Details, expected: string | null) {
  const recent = getDatabase()
    .$client.prepare<[string | null, string, number], { value: string }>(
      `SELECT value FROM (SELECT rowid, key, value FROM kv ORDER BY rowid DESC LIMIT 32)
       WHERE key GLOB 'research/event/*' AND length(CAST(value AS BLOB))<=32768
       AND json_extract(value,'$.interval')=? AND json_extract(value,'$.scope')='providers'
       AND json_extract(value,'$.payload.provider')=? AND json_extract(value,'$.payload.tmdbId')=?
       ORDER BY rowid DESC`,
    )
    .all(expected, row.provider, row.tmdbId);
  for (const entry of recent) {
    const { payload: previous } = observation.parse(JSON.parse(entry.value));
    if (
      previous.provider === "mal" &&
      row.provider === "mal" &&
      (previous.animeId !== row.animeId ||
        previous.section !== row.section ||
        previous.malId !== row.malId)
    )
      continue;
    if (
      Math.floor(previous.observedAt / 86400000) === Math.floor(row.observedAt / 86400000) &&
      isDeepStrictEqual({ ...previous, observedAt: row.observedAt }, row)
    )
      return null;
    break;
  }
  return row;
}

export function recordDetails(
  metadata: Awaited<ReturnType<typeof downloadShow>>,
  occasion: "add" | "refresh",
  expected: string | null,
) {
  record(
    "providers",
    () => {
      const { show, audience } = metadata;
      const row: Details = {
        kind: "provider",
        provider: "tmdb",
        tmdbId: show.tmdbId,
        occasion,
        observedAt: audience.observedAt,
        title: title(show.name),
        originalTitle: title(show.originalName),
        synopsis: providerSynopsis.safeParse(show.overview).data ?? null,
        score: audience.votes ? audience.score : null,
        votes: audience.votes,
      };
      return occasion === "add" ? row : changed(row, expected);
    },
    expected,
  );
}

export function recordMal(
  release: Release,
  animeId: number,
  tmdbId: number,
  section: "seasonal" | "archive",
  item: z.infer<typeof ratingDetails> | "unavailable" | "mismatch",
  expected: string | null,
) {
  record(
    "providers",
    () => {
      const rating = typeof item === "string" ? item : matchRating(release, item);
      const details = typeof item === "string" || rating === "mismatch" ? null : item;
      return changed(
        {
          kind: "provider",
          provider: "mal",
          observedAt: Date.now(),
          tmdbId,
          animeId,
          malId: release.id,
          section,
          releaseDate: release.date,
          state: typeof rating === "string" ? rating : "verified",
          title: title(details?.title),
          englishTitle: title(details?.alternative_titles?.en),
          originalTitle: title(details?.alternative_titles?.ja),
          synopsis: providerSynopsis.safeParse(details?.synopsis).data ?? null,
          score: typeof rating === "string" ? null : rating.mean,
          votes: details?.num_scoring_users ?? null,
        },
        expected,
      );
    },
    expected,
  );
}
