import { expect, it } from "vitest";
import { comparisonBallots } from "./inputs";
import { orderBallots, restoreOrder, signedOrder } from "./order-ballots";
import { poolScreen } from "./pool-screen";
import { digest } from "./snapshot";

it("replays the 36 frozen rotations without changing the evidence or losing a slot", async () => {
  const { manifest, references } = poolScreen();
  const originals = await comparisonBallots(manifest);
  const trials = await orderBallots();
  expect(trials).toHaveLength(36);
  expect(new Set(trials.map(({ ballot }) => digest(ballot))).size).toBe(36);
  const positiveHits = { early: 0, middle: 0, late: 0 };
  for (const { index, name, map, ballot } of trials) {
    const source = originals[index]?.input;
    const slots = manifest.slots[index];
    const reference = references[index];
    if (!source || !slots || !reference) throw Error("Missing original ballot");
    const size = slots.length;
    const target = slots.indexOf(reference.target);
    const offsets = { early: 1, middle: Math.floor(size / 2), late: size - 2 };
    expect(map[offsets[name]]).toBe(target);
    expect(ballot.preferences).toEqual(source.preferences);
    for (const [i, candidate] of ballot.candidates.entries()) {
      const original = map[i];
      if (original === undefined) throw Error("Missing original slot");
      expect(candidate).toEqual({ ...source.candidates[original], slot: i + 1 });
    }
    expect(restoreOrder(map, signedOrder(ballot))[0]).toBe(target + 1);
    const positive = ballot.preferences.filter(([, weight]) => weight > 0);
    if (restoreOrder(map, signedOrder({ ...ballot, preferences: positive }))[0] === target + 1)
      positiveHits[name]++;
  }
  expect(positiveHits).toEqual({ early: 12, middle: 9, late: 9 });
  expect(digest(trials)).toBe("7573d38e857d889869e6c1e8cf8417676b3b5859fb22baba5cfb9623c509ad78");
});

it("restores one-based rankings through a zero-based map without changing either", () => {
  expect(restoreOrder(Object.freeze([2, 0, 3, 1]), Object.freeze([3, 1, 4, 2]))).toEqual([
    4, 3, 2, 1,
  ]);
});

it.each([
  [[], []],
  [[1, 0], [1]],
  [
    [0, 0],
    [2, 1],
  ],
  [
    [0, 2],
    [2, 1],
  ],
  [
    [-1, 0],
    [2, 1],
  ],
  [
    [1, 0.5],
    [2, 1],
  ],
  [
    [1, 0],
    [2, 2],
  ],
  [
    [1, 0],
    [3, 1],
  ],
  [
    [1, 0],
    [1, 0],
  ],
  [
    [1, 0],
    [1, 1.5],
  ],
  [
    [1, 0],
    [1, Number.NaN],
  ],
])("rejects incomplete or invalid permutations %j and %j", (map, order) => {
  expect(() => restoreOrder(map, order)).toThrow();
});

it("counts each matching preference once, subtracts dislikes and keeps ties in presentation order", () => {
  const candidate = (slot: number, ...traits: string[]) => ({
    slot,
    traits,
    quality: 80,
    recommended: false,
  });
  const candidates = [
    candidate(4, "quiet", "quiet"),
    candidate(1, "jazz", "gore"),
    candidate(2, "jazz"),
    candidate(3, "quiet"),
  ];
  expect(
    signedOrder({
      preferences: [
        ["jazz", 5],
        ["quiet", 3],
        ["gore", -4],
      ],
      candidates,
    }),
  ).toEqual([2, 4, 3, 1]);
  expect(candidates.map((c) => c.slot)).toEqual([4, 1, 2, 3]);
});
