import { expect, it, vi } from "vitest";
import { sample, sampleOutcomes } from "./synthetic";
import { freeze, readFrozen } from "./snapshot";
import { replay } from "./replay";

function at<T>(list: T[], index = 0) {
  const item = list[index];
  if (item === undefined) throw Error("Incomplete test case");
  return item;
}

it("replays the final six without a model, network or clock dependency", async () => {
  const input = freeze([sample()]);
  const results = sampleOutcomes(input);
  const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network"));
  try {
    const first = await replay(input, results);
    const second = await replay(readFrozen(JSON.stringify(input)), results);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(spy).not.toHaveBeenCalled();
    expect(first.personalized.topOne).toBe(1);
    expect(first.control.topOne).toBe(0);
    expect(first.replayed?.mrr).toBe(1);
    expect(first.cases[0]?.draws[0]?.ranking).toBe("claude");
    expect(JSON.stringify(first)).not.toContain("Tag:");
  } finally {
    spy.mockRestore();
  }
});

it("detects a reversed order, averages draws within one case and reports fallbacks", async () => {
  const input = freeze([sample()]);
  const results = sampleOutcomes(input);
  const row = at(results.outcomes);
  const original = at(row.draws);
  if (!("order" in original)) throw Error("missing fixture order");
  row.draws.push({ order: original.order.toReversed() }, { failure: "timeout" });
  const data = await replay(input, results);
  const draws = at(data.cases).draws;
  expect(draws[1]?.rank).toBe(0);
  expect(draws[2]).toMatchObject({ ranking: "unavailable", rank: 1, failure: "timeout" });
  expect(data.replayed).toMatchObject({ count: 1, hits: 2 / 3, mrr: 2 / 3 });
  expect(data.fallbacks).toBe(1);
});

it("rejects future data, import timestamps, repeated aliases and changed snapshots", () => {
  const s = sample();
  const e = at(s.events);
  expect(() => freeze([{ ...s, events: [{ ...e, at: s.cutoff + 1 }] }])).toThrow();
  expect(() => freeze([{ ...s, events: [{ ...e, source: "import" }] }])).toThrow();
  expect(() =>
    freeze([{ ...s, candidates: [...s.candidates, { ...s.candidates[0], id: 800 }] }]),
  ).toThrow();
  const frozen = freeze([s]);
  expect(() => readFrozen(JSON.stringify({ ...frozen, sha256: "0".repeat(64) }))).toThrow();
});

it("rejects a slot order for another case, duplicate slots or a premature outcome", async () => {
  const input = freeze([sample()]);
  const results = sampleOutcomes(input);
  await expect(replay(input, { ...results, sha256: "f".repeat(64) })).rejects.toThrow();
  const row = at(results.outcomes);
  await expect(
    replay(input, { ...results, outcomes: [{ ...row, draws: [{ order: [1, 1] }] }] }),
  ).rejects.toThrow();
  await expect(
    replay(input, {
      ...results,
      outcomes: [{ ...row, start: { id: 1, at: 0, source: "manual" } }],
    }),
  ).rejects.toThrow();
});

it.each([
  "missingCatalog",
  "missingMapping",
  "sequel",
  "excluded",
  "outsideShortlist",
  "stale",
  "noStart",
] as const)("keeps %s separate from a ranking miss", async (reason) => {
  const s = sample();
  const first = at(s.candidates);
  if (reason === "missingCatalog") s.candidates.shift();
  if (reason === "missingMapping") first.tmdbId = null;
  if (reason === "sequel") s.sequels.push(first.id);
  if (reason === "excluded") s.dismissed.push(first.id);
  if (reason === "stale") s.stale.push(first.id);
  if (reason === "outsideShortlist") {
    s.events = [];
    s.candidates = Array.from({ length: 40 }, (_, i) => ({
      ...first,
      id: i + 1,
      tmdbId: i + 201,
      genres: ["G" + String(i)],
      quality: i + 1,
      popularity: i,
    }));
  }
  const input = freeze([s]);
  const results = sampleOutcomes(input);
  at(results.outcomes).draws = [];
  if (reason === "noStart") at(results.outcomes).start = null;
  const data = await replay(input, results);
  expect(data.cases[0]?.retrieval).toBe(reason);
  expect(data.personalized.count).toBe(reason === "outsideShortlist" ? 1 : 0);
  expect(data.replayed).toBeNull();
});

it("tracks small pools, the control, and the exact post-filtered slots readers saw", async () => {
  const s = sample();
  s.candidates = s.candidates.slice(0, 3);
  s.stale.push(3);
  const input = freeze([s]);
  const results = sampleOutcomes(input);
  at(results.outcomes).draws = [{ order: [2, 3, 1] }];
  const data = await replay(input, results);
  expect(data.popularity).toMatchObject({ mrr: 0.5 });
  expect(data.cases[0]).toMatchObject({ shown: 2, personalized: 1, eligible: 3 });
  expect(data.cases[0]?.draws[0]).toMatchObject({ rank: 2, shown: 2, overlap: 2 });
  expect(data.paired).toMatchObject({ losses: 1, deltaMRR: -0.5 });
  expect(data.smallPools.count).toBe(1);
});

it.each([0, 1, 2])("credits the published order with %i surviving picks", async (shown) => {
  const s = sample();
  s.candidates = s.candidates.slice(0, 3);
  s.stale = s.candidates.slice(shown).map((c) => c.id);
  const input = freeze([s]);
  const observe = vi.fn();
  const data = await replay(input, sampleOutcomes(input), observe);
  const used = shown === 2 ? 1 : 0;
  expect(data.cases[0]?.draws[0]).toMatchObject({ ranking: "claude", failure: null, shown });
  expect(data.used).toBe(used);
  expect(data.fallbacks).toBe(0);
  expect(observe).toHaveBeenCalledTimes(used);
  expect(data.usedOrders?.count ?? 0).toBe(used);
});

it("keeps the rank of a lone model pick even when the local list missed it", async () => {
  const s = sample();
  s.stale = s.candidates.filter((c) => c.id !== 2).map((c) => c.id);
  const input = freeze([s]);
  const results = sampleOutcomes(input);
  const row = at(results.outcomes);
  if (!row.start) throw Error("Missing start");
  row.start.id = 2;
  row.draws = [{ order: Array.from({ length: 12 }, (_, i) => 12 - i) }];
  const data = await replay(input, results);
  expect(data.cases[0]?.draws[0]).toMatchObject({ rank: 1, shown: 1, unchanged: false });
  expect(data.paired).toMatchObject({ wins: 1, deltaMRR: 1 });
  expect(data.usedOrders).toBeNull();
});

it("rejects invalid complete permutations, incomplete windows and orders with no usable preferences", async () => {
  const input = freeze([sample()]);
  const results = sampleOutcomes(input);
  const row = at(results.outcomes);
  row.followedThrough--;
  await expect(replay(input, results)).rejects.toThrow(/follow-up/);
  row.followedThrough++;
  row.draws = [{ order: Array.from({ length: 12 }, () => 1) }];
  await expect(replay(input, results)).rejects.toThrow(/Repeated slot/);
  const cold = freeze([{ ...sample(), events: [] }]);
  await expect(replay(cold, sampleOutcomes(cold))).rejects.toThrow(/ineligible/);
});

it("rejects changed in-memory snapshots, repeated case outcomes and starts credited across aliases", async () => {
  const s = sample();
  const first = freeze([s]);
  const results = sampleOutcomes(first);
  at(first.cases).dismissed.push(1);
  await expect(replay(first, results)).rejects.toThrow(/Changed snapshot/);
  const second = { ...sample(), caseId: 2, cutoff: s.cutoff + 86400000 };
  at(second.candidates).id = 1000;
  const input = freeze([s, second]);
  const outcomes = sampleOutcomes(input);
  await expect(replay(input, outcomes)).rejects.toThrow(/repeated first start/);
  const later = at(outcomes.outcomes, 1);
  if (!later.start) throw Error("missing alias start");
  later.start.id = 1000;
  await expect(replay(input, outcomes)).rejects.toThrow(/canonical/);
});

it("replays undated library traits without assigning an import time", async () => {
  const context = { "Tag: Quiet": 8 };
  const input = freeze([{ ...sample(), events: [], context }]);
  const scores = await replay(input, sampleOutcomes(input));
  expect(scores.personalized.topOne).toBe(1);
  expect(scores.control.topOne).toBe(0);
  expect(() => freeze([{ ...sample(), context: { changedAt: 5000 } }])).toThrow();
  expect(() => freeze([{ ...sample(), context: { "Tag: Quiet": Infinity } }])).toThrow();
});
