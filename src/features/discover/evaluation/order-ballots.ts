import type { RankingInput } from "../../../integrations/anthropic/client";
import { comparisonBallots } from "./inputs";
import { poolScreen } from "./pool-screen";
import { digest } from "./snapshot";

// Frozen before observing any model responses. Changing these inputs starts a new study.
const fingerprint = "7573d38e857d889869e6c1e8cf8417676b3b5859fb22baba5cfb9623c509ad78";

export async function orderBallots() {
  const { manifest, references } = poolScreen();
  const originals = await comparisonBallots(manifest);
  const trials = originals.flatMap(({ index, input }) => {
    const reference = references[index];
    const slots = manifest.slots[index];
    if (!reference || !slots) throw Error("Missing original ballot");
    const target = slots.indexOf(reference.target);
    if (target < 0) throw Error("Target absent from shortlist");
    const size = slots.length;
    const positions = [
      ["early", 1],
      ["middle", Math.floor(size / 2)],
      ["late", size - 2],
    ] as const;
    return positions.map(([name, position]) => {
      // Keep relative order cyclic. Only renumber the anonymous slots.
      const map = Array.from({ length: size }, (_, i) => (i + size + target - position) % size);
      const candidates = map.map((original, i) => {
        const candidate = input.candidates[original];
        if (!candidate) throw Error("Missing original candidate");
        return { ...candidate, slot: i + 1 };
      });
      const ballot = { ...input, candidates };
      return { index, name, map, ballot };
    });
  });
  if (digest(trials) !== fingerprint) throw Error("Changed order study ballots");
  return trials;
}

// Both directions must be bijective. Repeated positions necessarily leave a gap.
function permutation(values: readonly number[], base: number) {
  const seen = new Set(values);
  for (let i = 0; i < values.length; i++) if (!seen.has(i + base)) return false;
  return true;
}

// map[displayed index] is the original zero-based index. Both rankings are one-based.
export function restoreOrder(map: readonly number[], order: readonly number[]): number[] {
  if (!map.length || order.length !== map.length || !permutation(map, 0) || !permutation(order, 1))
    throw Error("Expected two complete slot permutations");
  return order.map((slot) => {
    const original = map[slot - 1];
    if (original === undefined) throw Error("Unknown displayed slot");
    return original + 1;
  });
}

// Use only the evidence visible to the model. Stable sorting preserves ties.
export function signedOrder(input: RankingInput): number[] {
  return input.candidates
    .map(({ slot, traits }) => ({
      slot,
      score: input.preferences.reduce(
        (sum, [trait, weight]) => (traits.includes(trait) ? sum + weight : sum),
        0,
      ),
    }))
    .sort((a, b) => b.score - a.score)
    .map(({ slot }) => slot);
}

// Opposite profiles and position changes can share a catalog. Preserve duplicate
// candidates but ignore presentation slots and preference weights.
export function countCatalogs(ballots: readonly RankingInput[]) {
  const catalogs = ballots.map((input) =>
    input.candidates
      .map(({ traits, quality, recommended }) => digest({ traits, quality, recommended }))
      .sort()
      .join(),
  );
  return new Set(catalogs).size;
}
