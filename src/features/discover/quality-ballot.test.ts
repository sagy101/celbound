import { it, expect } from "vitest";
import { ballot } from "./season-selection";
it("sends the same ranking signal to the model without the provider identifiers and vote details", () => {
  const candidate = {
    id: 38,
    genres: [],
    features: {},
    quality: 61,
    rankingQuality: 84,
    rankingMal: { mean: 8.4, votes: 5000, at: 2000 },
    popularity: 2,
    recommendedBy: null,
  };
  expect(ballot([candidate], {}).candidates).toEqual([
    { slot: 1, traits: [], recommended: false, quality: 84 },
  ]);
});
