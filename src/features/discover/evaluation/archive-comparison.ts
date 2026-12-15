import { affinity } from "../../../domain/taste/profile";
import type { Anime } from "../../../integrations/anilist/media";
import { archivePage } from "../archive-page";
import { archiveIds, firstEntries, quarterStart } from "../archive-pool";
import { archiveSelection } from "../archive-selection";
import { digest } from "./snapshot";

type Selection = Parameters<typeof archiveSelection>;
interface Draw {
  now: Date;
  mapping: Selection[1];
  sources: Selection[2];
  weights: Selection[3];
  connections: ReadonlyMap<number, number>;
  excluded: ReadonlySet<number>;
  withdrawn: ReadonlySet<number>;
  rows: Anime[];
}

function coverage(rows: Anime[]) {
  const byYear: Record<number, number> = {};
  let undated = 0;
  for (const {
    date: { year },
  } of rows) {
    if (!year || year < 1) undated++;
    else byYear[year] = (byYear[year] ?? 0) + 1;
  }
  const years = Object.keys(byYear).map(Number);
  const unobservedWithinRange = years.length
    ? Math.max(...years) - Math.min(...years) + 1 - years.length
    : 0;
  return {
    titles: rows.length,
    byYear,
    undated,
    unobservedWithinRange,
    continuing: rows.filter((a) => a.status === "RELEASING").length,
  };
}

function page(rows: Anime[], weights: Draw["weights"]) {
  // Equal positive and negative contributions can leave a rounding residue.
  // This tolerance only affects the diagnostic, never the serving order.
  const fit = rows.map((a) => {
    const score = affinity(weights, a.features);
    return Math.abs(score) < 1e-12 ? 0 : score;
  });
  return {
    ...coverage(rows),
    orderHash: digest(rows.map((a) => a.id)),
    genres: new Set(rows.flatMap((a) => a.genres)).size,
    positive: fit.filter((x) => x > 0).length,
    conflicts: fit.filter((x) => x < 0).length,
    meanFit: fit.length ? fit.reduce((a, b) => a + b, 0) / fit.length : null,
  };
}

// Replay a single bounded draw. Only titles present in the original response
// can enter either order, even when a withdrawal opens a slot.
export function archiveComparison(draw: Draw) {
  const { now, mapping, weights, sources, excluded, connections, withdrawn } = draw;
  const requested = new Set(archiveIds(mapping, connections, excluded, now));
  const { available, eligible, ...retrieval } = archivePage(draw.rows, requested, now, (id) => {
    const entry = mapping.get(id);
    if (!entry) throw Error("Archive request lost its mapping");
    return !withdrawn.has(entry.tmdbId);
  });
  eligible.sort((a, b) => a.id - b.id);
  const quarter = new Date(quarterStart(now)).toISOString().slice(0, 10);
  const poolHash = digest({
    quarter,
    candidates: eligible.map(({ id, genres, features, quality, popularity, date, status }) => ({
      id,
      tmdbId: mapping.get(id)?.tmdbId,
      genres,
      features,
      status,
      quality,
      popularity,
      date: [date.year, date.month, date.day],
      linked: sources.has(id),
    })),
  });
  const local = archiveSelection(eligible, mapping, sources, weights);
  const picks = local.slice(0, 6).map(({ id }) => {
    const row = available.get(id);
    if (!row) throw Error("Archive selection left its pool");
    return row;
  });
  const popular = eligible
    .toSorted((a, b) => b.popularity - a.popularity || a.id - b.id)
    .slice(0, 6);
  const entries = firstEntries(mapping, excluded);
  const ambiguous = [...entries.values()].filter((id) => id === null).length;
  return {
    quarter,
    poolHash,
    mapping: { ambiguous, unique: entries.size - ambiguous },
    requested: requested.size,
    ...retrieval,
    available: coverage([...available.values()]),
    eligible: coverage(eligible),
    reachable: local.length,
    personalized: page(picks, weights),
    popularity: page(popular, weights),
    overlap: picks.filter((a) => popular.includes(a)).length,
  };
}
