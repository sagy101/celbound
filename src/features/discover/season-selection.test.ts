import { expect, it } from "vitest";
import { selectSeason, type RankingTrace } from "./season-selection";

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

const pool = Array.from({ length: 36 }, (_, i) => ({
  id: i + 1,
  quality: 80,
  genres: ["Genre " + String(i % 7)],
  features: { ["Tag: " + String(i)]: 1 },
  popularity: 100,
  recommendedBy: null,
}));
const taste = { "Tag: 0": 2 };

it.each(["local", "claude", "unavailable"] as const)(
  "extends the %s opening spread without changing the ballot or its six-pick replay",
  async (mode) => {
    let calls = 0;
    const order =
      mode === "local"
        ? undefined
        : () => {
            calls++;
            return Promise.resolve(
              mode === "claude" ? Array.from({ length: 30 }, (_, i) => 30 - i) : null,
            );
          };
    const replay: RankingTrace = {};
    const first = await selectSeason(pool, taste, order, replay);
    expect(first.picks).toHaveLength(6);
    calls = 0;
    const trace: RankingTrace = {};
    const issue = await selectSeason(pool, taste, order, trace, 18);
    expect(issue.ranking).toBe(mode);
    expect(issue.picks.slice(0, 6)).toEqual(first.picks);
    expect(trace).toEqual(replay);
    expect(calls).toBe(mode === "local" ? 0 : 1);
    expect(issue.picks).toHaveLength(18);
    expect(new Set(issue.picks.map((p) => p.id)).size).toBe(18);
    expect(issue.picks.slice(6).every((p) => trace.request?.slots.includes(p.id))).toBe(true);
    if (mode === "claude") {
      // The ballot was reversed. The second spread should continue that order.
      const next = trace.request?.slots
        .toReversed()
        .find((id) => !first.picks.some((p) => p.id === id));
      expect(issue.picks[6]?.id).toBe(next);
    }
    for (const start of [0, 6, 12]) {
      const spread = issue.picks.slice(start, start + 6);
      expect(spread.filter((p) => p.wildcard)).toHaveLength(1);
      expect(spread.every((p) => p.why.length > 0)).toBe(true);
      const genres = spread.map(({ id }) => pool.find((c) => c.id === id)?.genres[0]);
      for (const genre of new Set(genres))
        expect(genres.filter((g) => g === genre).length).toBeLessThanOrEqual(2);
    }
    const again = await selectSeason(pool.toReversed(), taste, order, undefined, 18);
    expect(again).toEqual(issue);
  },
);

it("stops early instead of padding extra spreads with conflicts or breaking a genre cap", async () => {
  const prospects = pool.slice(0, 12);
  const conflicts = Object.fromEntries(
    prospects.slice(8).map((c) => ["Tag: " + String(c.id - 1), -10]),
  );
  const { picks } = await selectSeason(prospects, conflicts, undefined, undefined, 18);
  expect(picks).toHaveLength(8);
  expect(picks.some((p) => p.id > 8)).toBe(false);
  const narrow = pool.map((c) => ({ ...c, genres: ["Mystery"] }));
  expect((await selectSeason(narrow, {}, undefined, undefined, 18)).picks).toHaveLength(2);
});
