import { expect, it } from "vitest";
import { pairedInterval } from "./paired-interval";
import { report } from "./report";
import { freeze } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

function edition(day: number) {
  const s = sample();
  s.caseId = day + 1;
  s.cutoff += day * 86400000;
  for (const c of s.candidates) {
    c.id += day * 100;
    c.tmdbId = c.id + 5000;
  }
  return s;
}

it.each([3, 6, 21])("keeps a block tied with %i draws for its last start", async (count) => {
  // Each independent block moves first to miss, third to first, and miss to third.
  // The two other draws per start stay local, so each block sums to exactly zero.
  const input = freeze([0, 1, 2, 40, 41, 42].map(edition));
  const labels = sampleOutcomes(input);
  const moves = [
    [1, 12],
    [3, 1],
    [7, 3],
  ] as const;
  for (const [i, row] of labels.outcomes.entries()) {
    const move = moves[i % 3];
    if (!move || !row.start) throw Error("Missing paired start");
    const [from, to] = move;
    const target = input.slots[i]?.[from - 1];
    if (!target) throw Error("Missing target");
    row.start.id = target;
    const local = Array.from({ length: 12 }, (_, j) => j + 1);
    const order = local.filter((slot) => slot !== from);
    order.splice(to - 1, 0, from);
    const draws = [{ order }, { order: local }, { order: local }];
    row.draws = from === 7 ? Array.from({ length: count / 3 }, () => draws).flat() : draws;
  }
  const result = await report(input, labels);
  expect(result.orders.used).toBe(12 + 2 * count);
  expect.soft(result.paired).toEqual({ wins: 4, ties: 0, losses: 2, deltaMRR: 0 });
  expect(result.uncertainty).toMatchObject({ groups: 2, interval: { low: 0, high: 0 } });
});

it("uses release chains through unscored rows without extending the scored windows", () => {
  const cases = [0, 7, 14, 42].map(edition);
  const weights = new Map([
    [1, 60],
    [15, -60],
  ]);
  const independent = freeze(cases);
  expect(pairedInterval(independent, weights)).toMatchObject({
    groups: 2,
    interval: { low: -1, high: 1 },
  });
  const middle = cases[1],
    link = cases[3];
  if (!middle || !link) throw Error("Missing controls");
  // The unscored rows share release 704 and each shares an endpoint.
  const candidate = sample().candidates[0];
  if (!candidate) throw Error("Missing release");
  middle.candidates.push({ ...candidate, id: 2, tmdbId: null });
  link.candidates.push(
    { ...candidate, id: 704, tmdbId: null },
    { ...candidate, id: 1404, tmdbId: null },
  );
  expect(pairedInterval(freeze(cases), weights)).toEqual({ groups: 1, interval: null });
  expect(pairedInterval(independent, weights).groups).toBe(2);
  const sameDay = freeze([edition(0), { ...edition(14), cutoff: sample().cutoff }]);
  expect(pairedInterval(sameDay, weights)).toEqual({ groups: 1, interval: null });
});
