import { z } from "zod";
import type { TvMapping } from "../../integrations/idmap/client";

// Recheck the same coordinates at publication that bind a saved ballot to a release.
export function coordinates(link: TvMapping | undefined) {
  if (!link) return;
  const { tmdbId, season, offset = 0, malId, disputedStarts } = link;
  return JSON.stringify({ tmdbId, season, offset, malId, disputedStarts });
}

// Only comparisons ignore the order of disputed rows. Keep persisted pointers and
// ranking fingerprints byte-for-byte compatible with earlier releases.
const dispute = z.object({
  disputedStarts: z.array(z.object({ season: z.int().nullable(), offset: z.int() })),
});

export function matchesCoordinates(expected: string | undefined, current: TvMapping | undefined) {
  if (expected === coordinates(current)) return true;
  if (!expected || !current?.disputedStarts) return false;
  let saved: ReturnType<typeof dispute.safeParse>;
  try {
    saved = dispute.safeParse(JSON.parse(expected));
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
  if (!saved.success) return false;
  // Rebuild the original bytes using only the saved order. Every other field must agree.
  const previous = { ...current, disputedStarts: saved.data.disputedStarts };
  return coordinates(previous) === expected && sameRelease(previous, current);
}

function comparable(link: TvMapping | undefined) {
  if (!link?.disputedStarts) return coordinates(link);
  const disputedStarts = link.disputedStarts.toSorted((a, b) =>
    a.season === b.season ? a.offset - b.offset : (a.season ?? -Infinity) - (b.season ?? -Infinity),
  );
  return coordinates({ ...link, disputedStarts });
}

export function sameRelease(before: TvMapping | undefined, after: TvMapping | undefined) {
  return before === after || comparable(before) === comparable(after);
}

export function release(id: number, m: TvMapping) {
  // Contradictory season evidence cannot establish an alias for dismissal or sequel selection.
  if (m.disputedStarts) return "disputed/" + String(id);
  return [m.tmdbId, m.season, m.offset ?? 0].join("/");
}

// Different listings of one release share a dismissal. A later part remains eligible.
export function hiddenPicks(mapping: ReadonlyMap<number, TvMapping>, dismissed: Set<number>) {
  if (!dismissed.size) return dismissed;
  const hidden = new Set(dismissed);
  const releases = new Set<string>();
  for (const id of dismissed) {
    const m = mapping.get(id);
    if (m) releases.add(release(id, m));
  }
  for (const [id, m] of mapping) if (releases.has(release(id, m))) hidden.add(id);
  return hidden;
}
