import { isDeepStrictEqual } from "node:util";
import type { Anime } from "../../integrations/anilist/media";
import { archiveStatus } from "./archive-pool";

// Collect the entire response before ranking. A second, contradictory row
// invalidates the ID in either order, even if a third row repeats the first.
export function archivePage(
  rows: readonly Anime[],
  requested: ReadonlySet<number>,
  now: Date,
  retained: (id: number) => boolean,
) {
  const available = new Map<number, Anime>();
  const conflicts = new Set<number>();
  let unexpected = 0;
  let duplicates = 0;
  for (const row of rows) {
    if (!requested.has(row.id)) {
      unexpected++;
      continue;
    }
    const previous = available.get(row.id);
    if (!previous) {
      // Addition order can otherwise change an exact taste tie and the wildcard.
      const features = Object.fromEntries(
        Object.entries(row.features).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
      available.set(row.id, { ...row, features });
    } else {
      duplicates++;
      if (!isDeepStrictEqual(previous, row)) conflicts.add(row.id);
    }
  }
  const missing = requested.size - available.size;
  for (const id of conflicts) available.delete(id);
  const withheld = { withdrawn: 0, date: 0, prequel: 0, format: 0, status: 0, later: 0 };
  const eligible: Anime[] = [];
  for (const row of available.values()) {
    const reason = retained(row.id) ? archiveStatus(row, now) : "withdrawn";
    if (reason === "eligible") eligible.push(row);
    else withheld[reason]++;
  }
  return {
    available,
    eligible,
    withheld,
    missing,
    conflicts: conflicts.size,
    duplicates,
    unexpected,
  };
}
