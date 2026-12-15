import { expect, it } from "vitest";
import { selectSeason } from "./season-selection";

it("keeps a sole taste match when using local order or falling back from a larger ballot", async () => {
  const candidates = Array.from({ length: 7 }, (_, i) => ({
    id: i + 1,
    quality: i === 0 ? 88 : 80,
    genres: [i < 3 ? "shared" : "genre-" + String(i)],
    features: { ["Tag: " + String(i)]: 1 },
    popularity: 1000,
    recommendedBy: i === 2 ? "Other series" : null,
  }));
  const weights = { "Tag: 0": 1 };
  const local = await selectSeason(candidates, weights);
  expect(local.picks.find((p) => p.id === 1)).toMatchObject({ wildcard: false });
  for (const outcome of [null, "local"] as const) {
    const fallback = await selectSeason(candidates, weights, () => Promise.resolve(outcome));
    expect(fallback.ranking).toBe(outcome === null ? "unavailable" : "local");
    expect(fallback.picks).toEqual(local.picks);
  }
});
