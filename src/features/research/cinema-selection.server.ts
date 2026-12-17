import { getDatabase } from "../../db/client";
import { describeCandidate } from "../../domain/playback/diagnostics";
import type { PlaybackTarget, VideoCandidate } from "../../lib/cinema";
import { cinemaSearchInterval, record } from "./store.server";

function researchDatabase() {
  try {
    return getDatabase();
  } catch {
    // Optional research must not block a release lookup when storage is unavailable.
    console.error("Recommendation research unavailable. Check private storage.");
    return null;
  }
}

export function selectionPeriod(): string | null {
  const db = researchDatabase();
  return db ? cinemaSearchInterval(db) : null;
}

// Called once for the menu and once on an explicit pick, never for transfer polling.
export function recordSelection(
  period: string | null,
  target: PlaybackTarget,
  options: readonly VideoCandidate[],
  action: "ready" | "preparable",
  picked: number | null,
): void {
  if (!period) return;
  const db = researchDatabase();
  if (!db) return;
  record(
    "cinema",
    () => ({
      kind: "cinema-selection",
      tmdbId: target.showId,
      episodeId: target.episodeId,
      season: target.season,
      episode: target.episode,
      intent: target.intent,
      action,
      picked,
      ready: action === "ready" ? options.length : 0,
      // Account readiness says nothing about the provider's global cache.
      cached: null,
      choices: options.map(({ filename, reportedSeeders }, index) => {
        const { rank, container, resolution } = describeCandidate(index + 1, "accepted", filename);
        return { rank, container, resolution, reportedSeeders: reportedSeeders ?? null };
      }),
    }),
    period,
    db,
  );
}
