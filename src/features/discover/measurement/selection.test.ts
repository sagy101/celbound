import { expect, it } from "vitest";
import { selectSeason } from "../season-selection";
it("distinguishes a short model selection from an unrequested local ranking", async () => {
  const pool = ["AB", "A", "A", "B", "B", "C", "D"].map((genres, i) => ({
    id: i + 1,
    genres: genres.split(""),
    popularity: 500,
    quality: i === 0 ? 1 : 90,
    features: { ["Tag: " + String(i)]: 1 },
    recommendedBy: null,
  }));
  const local = await selectSeason(pool, { "Tag: 4": 4 });
  const result = await selectSeason(pool, { "Tag: 4": 4 }, (input) =>
    Promise.resolve(input.candidates.map((c) => c.slot).toReversed()),
  );
  expect(result.picks).toEqual(local.picks);
  expect(result.ranking).toBe("shorter");
});
