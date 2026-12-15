import type { TvMapping } from "../../integrations/idmap/client";

// Recheck the same coordinates at publication that bind a saved ballot to a release.
export function coordinates(link: TvMapping | undefined) {
  if (!link) return;
  const { tmdbId, season, offset = 0, malId, disputedStarts } = link;
  return JSON.stringify({ tmdbId, season, offset, malId, disputedStarts });
}

export function sameRelease(before: TvMapping | undefined, after: TvMapping | undefined) {
  return before === after || coordinates(before) === coordinates(after);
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
