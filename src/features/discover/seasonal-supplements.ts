import {
  choosePicks,
  localScore,
  type Candidate,
  type RankedPick,
} from "../../domain/recommend/rank";
import type { Features } from "../../domain/taste/profile";
import { eligibleSupplement } from "./category-quality";
import { categoryTarget, themes, type Theme } from "./themes";
import type { DiscoverCard } from "./types";

type Supplement = RankedPick & { themes: Theme[]; localFill: true };

// Keep For You fixed. A title earns its slot separately in each sparse
// category, so a shared genre cannot pad an already full shelf.
export function seasonalSupplements(
  candidates: readonly Candidate[],
  weights: Features,
  cards: ReadonlyMap<number, DiscoverCard>,
  picks: readonly DiscoverCard[],
): Supplement[] {
  const seen = new Set(picks.map((card) => card.id));
  const pool = candidates.filter((c) => !seen.has(c.id) && eligibleSupplement(c, weights));
  const earned = new Map<number, Supplement>();
  for (const theme of themes) {
    if (theme === "For You") continue;
    const need = categoryTarget - picks.filter((card) => card.themes?.includes(theme)).length;
    if (need <= 0) continue;
    const matches = pool.filter((c) => cards.get(c.id)?.themes?.includes(theme));
    for (const pick of choosePicks(matches, weights, need)) {
      const prior = earned.get(pick.id);
      if (prior) prior.themes.push(theme);
      else earned.set(pick.id, { ...pick, themes: [theme], localFill: true });
    }
  }
  // A second choice for one theme might be the first choice for another.
  // Preserve the strongest match at the front, independent of theme order.
  return pool
    .filter((c) => earned.has(c.id))
    .sort((a, b) => localScore(b, weights) - localScore(a, weights) || a.id - b.id)
    .flatMap((c) => earned.get(c.id) ?? []);
}
