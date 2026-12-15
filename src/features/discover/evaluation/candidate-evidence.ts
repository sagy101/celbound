import type { RankingInput } from "../../../integrations/anthropic/client";
import type { prepare } from "./snapshot";

// Extend only the selected traits in frozen slot order. Keep the source records local.
export function candidateEvidence(
  { preferences, candidates }: RankingInput,
  { eligible, slots }: ReturnType<typeof prepare>,
) {
  const rows = candidates.map(({ slot, traits, quality, recommended }) => {
    const source = eligible.find((c) => c.id === slots[slot - 1]);
    if (!source) throw Error("Missing candidate evidence");
    const weighted = traits.map((name): [string, number] => {
      const weight = source.features[name];
      if (weight === undefined) throw Error("Missing candidate trait");
      return [name, Math.round(weight * 100)];
    });
    const relevance = { slot, quality, recommended, traits: weighted };
    const connection = source.connection ?? (recommended ? "unknown" : "none");
    return { relevance, connected: { ...relevance, connection } };
  });
  return {
    relevance: { preferences, candidates: rows.map((row) => row.relevance) },
    connection: { preferences, candidates: rows.map((row) => row.connected) },
  };
}
