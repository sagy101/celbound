import { expect, it } from "vitest";
import { ratingBand, rankingQuality } from "../domain/recommend/quality";
import { choosePicks } from "../domain/recommend/rank";

it.each([
  [5.99, "poor"],
  [6, "ok"],
  [6.99, "ok"],
  [7, "good"],
  [8, "good"],
  [8.01, "great"],
  [9, "great"],
  [9.01, "amazing"],
] as const)("classifies a verified %d as %s", (mean, band) => {
  expect(ratingBand(mean)).toBe(band);
});
it("tempers small vote counts without reversing bands", () => {
  const means = [5.99, 6, 6.99, 7, 8, 8.01, 9, 9.01, 10];
  const scores = means.map((mean) => rankingQuality(mean, 50000));
  for (let i = 1; i < scores.length; i++)
    expect(scores.at(i)).toBeGreaterThan(scores.at(i - 1) ?? 0);
  expect(rankingQuality(5, 2)).toBeGreaterThan(rankingQuality(5, 50000));
  expect(rankingQuality(9.5, 2)).toBeLessThan(rankingQuality(9.5, 50000));
});
it("uses the preferred score for ordering but never prints it as an AniList score", () => {
  const first = {
    id: 1,
    genres: [],
    features: {},
    quality: 86,
    popularity: 1,
    recommendedBy: null,
  };
  const second = { ...first, id: 2, quality: 64 };
  expect(choosePicks([first, second], {}, 2)[0]?.id).toBe(1);
  const preferred = [
    { ...first, rankingQuality: rankingQuality(5.99, 50000) },
    { ...second, rankingQuality: rankingQuality(8.3, 50000) },
  ];
  expect(choosePicks(preferred, {}, 2)[0]).toMatchObject({ id: 2, why: "64% on AniList" });
});
it("keeps the same ranking signal when vote growth only affects decimal noise", () => {
  expect(rankingQuality(8.7, 50000)).toBe(rankingQuality(8.7, 50001));
  expect(rankingQuality(8.7, 50000)).toBeGreaterThan(rankingQuality(8.7, 100));
});
