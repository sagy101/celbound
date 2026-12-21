import { expect, it } from "vitest";
import { recentRating, rememberRating } from "./ranking-scores";

it("bounds display scores by recency and stops using them at 24 hours", () => {
  function insert(id: number) {
    rememberRating(id, "key", { id, mean: 8, votes: 300 }, null);
  }
  for (let i = 1; i <= 256; i++) insert(i);
  insert(1);
  insert(257);
  const now = { at: Date.now(), providers: null };
  expect(recentRating(2, now)).toBeUndefined();
  expect(recentRating(257, now)).toBeDefined();
  const latest = recentRating(1, now);
  if (!latest) throw Error("Missing refreshed rating");
  const end = latest.score.at + 24 * 3600 * 1000;
  expect(recentRating(1, { ...now, at: end - 1 })).toEqual(latest);
  expect(recentRating(1, { ...now, at: end })).toBeUndefined();
});
