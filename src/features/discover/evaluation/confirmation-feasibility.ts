import { comparisonAttemptLimit } from "./budget";
import { countPairedGroups } from "./paired-interval";
import { publicationTime, publishable, type Frozen, type Snapshot } from "./snapshot";

export const confirmationPlan = { minimumStarts: 20, arms: 2, draws: 3 } as const;

// One case can score at most one start. One canonical series can only
// start once. Reassign earlier choices when a later case has fewer options.
function distinctStarts(pools: number[][]) {
  const taken = new Map<number, number[]>();
  function match(pool: number[], visited: Set<number>): boolean {
    for (const id of pool) {
      if (visited.has(id)) continue;
      visited.add(id);
      const prior = taken.get(id);
      if (!prior || match(prior, visited)) {
        taken.set(id, pool);
        return true;
      }
    }
    return false;
  }
  for (const pool of pools) match(pool, new Set());
  return taken.size;
}

export function confirmationFeasibility(
  input: Frozen,
  eligible: Snapshot[],
  families: ReadonlyMap<number, number> | undefined,
) {
  // Simultaneous eligible copies were already checked for equivalence.
  // Only the last copy can receive credit, even though all consume draws.
  const byTime = new Map<number, number[]>();
  for (const s of eligible) {
    byTime.set(
      publicationTime(s),
      publishable(s).flatMap((c) => c.tmdbId ?? []),
    );
  }
  const pools = [...byTime.values()];
  const startUpperBound = distinctStarts(pools);
  const { minimumStarts, arms, draws } = confirmationPlan;
  return {
    minimumStarts,
    requiredAttempts: eligible.length * arms * draws,
    attemptLimit: comparisonAttemptLimit,
    publishableSeries: new Set(pools.flat()).size,
    startUpperBound,
    // Dropping a scored observation can split a chain of overlapping
    // windows. This count only applies when every eligible case scores.
    groupsIfAllScore:
      families && startUpperBound > 0 && startUpperBound === eligible.length
        ? countPairedGroups(input, eligible, families)
        : null,
  };
}
