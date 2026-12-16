import type { RankingInput } from "../../../integrations/anthropic/client";
import { candidateEvidence } from "./candidate-evidence";
import { inputVariants } from "./inputs";
import { selection, type selectionOrders } from "./simultaneous-selection";
import { digest, type prepare, type Snapshot } from "./snapshot";
import { tasteEvidence } from "./taste-evidence";

// Match checkPublications across process restarts. Preserve ordered lists and
// canonicalize Maps and Sets explicitly. JSON alone would discard their contents.
export function publicationSignature(
  key: string,
  snapshot: Snapshot,
  input: RankingInput,
  prepared: ReturnType<typeof prepare>,
  orders?: ReturnType<typeof selectionOrders>,
) {
  const { pool, reserve, ...ordered } = selection(snapshot, prepared, orders);
  return digest({
    key,
    variants: inputVariants(input, prepared),
    metadata: candidateEvidence(input, prepared),
    taste: tasteEvidence(input, snapshot),
    ordered,
    pool: [...pool]
      .sort(([a], [b]) => (a ?? 0) - (b ?? 0))
      .map(([series, row]) => [
        series,
        {
          ...row,
          genres: [...row.genres].sort(),
          features: Object.entries(row.features).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        },
      ]),
    reserve: [...reserve].sort(([a], [b]) => (a ?? 0) - (b ?? 0)),
  });
}
