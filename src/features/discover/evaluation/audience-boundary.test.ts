import { expect, it } from "vitest";
import { audience } from "./audience";
import { freeze } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

it.each([
  ["malRaw", 8.06, 7.26, 1000],
  ["mal", 7.48, 6.52, 5000],
] as const)(
  "keeps the inclusive eight-point boundary with %s ratings",
  async (policy, high, low, votes) => {
    // The adjusted pair is 74 and 66 after shrinking towards 70.
    const s = sample();
    const firstSix = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => ["Tag: " + String(i), 2]),
    );
    for (const [context, expected] of [
      [firstSix, 1 / 6], // A neutral wildcard
      [{ "Tag: 6": 0.001 }, 1 / 5], // The only personal match
    ] as const) {
      for (const score of [low - 0.01, low, low + 0.01]) {
        const candidates = s.candidates.slice(0, 7).map((c, i) => ({
          ...c,
          features: { ["Tag: " + String(i)]: 1 },
          popularity: 100,
          anilistAt: s.cutoff,
          mal: { mean: i === 6 ? score : high, votes, at: s.cutoff },
        }));
        const frozen = freeze([{ ...s, candidates, context, events: [] }]);
        const labels = sampleOutcomes(frozen);
        const start = labels.outcomes[0]?.start;
        if (!start) throw Error("Missing fictional start");
        start.id = 7;
        const arms = await audience(frozen, labels);
        const arm = arms.find((a) => a.policy === policy);
        expect(arm?.paired.scored.mrr).toBe(score < low ? 0 : expected);
      }
    }
  },
);

// 7.92 with 200 votes and 7.23 with 2,000 both shrink to exactly 1073/15.
// A real difference, even below a hundredth, still breaks the tie for the last place.
it.each([
  [7.92, 200, 7.23, 2000, 1 / 5],
  [7.23, 2000, 7.92, 200, 1 / 5],
  [7.92, 200, 7.23000001, 2000, 0],
] as const)(
  "ranks adjusted and blended MAL scores for %s (%i votes) against %s (%i votes)",
  async (left, leftVotes, right, rightVotes, expected) => {
    const s = sample();
    const candidates = s.candidates.slice(0, 7).map((c, i) => ({
      ...c,
      popularity: 100,
      quality: i < 5 ? 90 : 74,
      anilistAt: s.cutoff,
      mal: {
        mean: i < 5 ? 9 : i === 5 ? left : right,
        votes: i < 5 ? 10000 : i === 5 ? leftVotes : rightVotes,
        at: s.cutoff,
      },
    }));
    const frozen = freeze([{ ...s, candidates, events: [] }]);
    const labels = sampleOutcomes(frozen);
    const start = labels.outcomes[0]?.start;
    if (!start) throw Error("Missing fictional start");
    start.id = 6;
    const arms = await audience(frozen, labels);
    const rank = (policy: string) => arms.find((a) => a.policy === policy)?.paired.scored.mrr;
    expect(rank("anilist")).toBe(1 / 5);
    expect(rank("malRaw")).toBe(left > right ? 1 / 5 : 0);
    expect([rank("mal"), rank("blend")]).toEqual([expected, expected]);
  },
);
