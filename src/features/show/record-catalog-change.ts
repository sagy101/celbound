import { recordTracking } from "./record-tracking";
import type { LibraryShow } from "./types";

// Both lists are active episodes in story order, read under the refresh lock.
// Title, artwork and refresh-time changes have no bearing on viewing opportunity.
export function recordCatalogChange(
  before: LibraryShow,
  after: LibraryShow,
  expected: string | null,
) {
  if (!expected) return;
  const old = before.episodes.filter((e) => e.seasonNumber > 0);
  const current = after.episodes.filter((e) => e.seasonNumber > 0);
  const ended = (status: string) => status === "Ended" || status === "Canceled";
  if (
    ended(before.tmdbStatus) === ended(after.tmdbStatus) &&
    old.length === current.length &&
    old.every((e, i) => {
      const next = current[i];
      return (
        e.tmdbId === next?.tmdbId &&
        e.seasonNumber === next.seasonNumber &&
        e.episodeNumber === next.episodeNumber &&
        e.airDate === next.airDate &&
        e.runtime === next.runtime
      );
    })
  )
    return;
  recordTracking(
    after.tmdbId,
    Date.now(),
    { gesture: "catalog", prior: old, ended: ended(before.tmdbStatus) },
    expected,
  );
}
