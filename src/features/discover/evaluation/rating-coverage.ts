import { selectionPool, type Snapshot } from "./snapshot";

function dated(c: Snapshot["candidates"][number]) {
  return c.quality > 0 && c.anilistAt !== undefined;
}

// A stale rival can take a slot before it disappears at publication.
// Measure support on every original contender, before changing any score.
export function support(s: Snapshot) {
  const rivals = selectionPool(s);
  if (!rivals.some((c) => !s.stale.includes(c.id))) return "unpublishable";
  const pairs = rivals.filter((c) => c.mal && dated(c));
  if (!pairs.length) return "none";
  return pairs.length === rivals.length ? "complete" : "partial";
}

// Count raw inputs even when no comparison is possible. A title can compete in multiple editions.
export function ratingCoverage(cases: Snapshot[]) {
  const titles = cases.flatMap(selectionPool);
  return {
    contenders: titles.length,
    anilistDated: titles.filter(dated).length,
    anilistUndated: titles.filter((c) => c.quality > 0 && !dated(c)).length,
    mal: titles.filter((c) => c.mal).length,
    pairs: titles.filter((c) => c.mal && dated(c)).length,
    completeEditions: cases.filter((s) => support(s) === "complete").length,
  };
}
