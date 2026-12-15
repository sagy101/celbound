import { expect, it } from "vitest";
import { tradeoffPlan } from "./tradeoff-plan";
import { tradeoffResults } from "./tradeoff-results";
import { restoreOrder } from "./order-ballots";

async function echo() {
  return (await tradeoffPlan()).map((step) => ({
    ...step,
    ms: 123,
    charged: 10,
    truncated: false,
    draw: {
      order: restoreOrder(
        step.map,
        step.ballot.candidates.map((c) => c.slot),
      ),
    },
  }));
}
it("separates position sensitivity from repeat variation on the displayed six", async () => {
  const calls = await echo();
  const results = await tradeoffResults(calls);
  expect(results).toMatchObject({
    apiCalls: 0,
    costUsd: 0,
    scope: "fictional",
    catalogs: 8,
    verdict: "inconclusive",
    judges: { sameLeader: 7 },
  });
  for (const arm of [results.deployed, results.adaptive]) {
    expect(arm.all.lists).toBe(32);
    expect(arm.all.repeats).toMatchObject({ pairs: 16, sameOrder: 16 });
    expect(arm.all.swaps).toMatchObject({ pairs: 16, leaderChanges: 8 });
    expect(arm.common).toEqual(arm.all);
  }
  expect(results.signed.all.swaps.leaderChanges).toBe(16);
  for (const arm of [results.local, results.canonical]) {
    expect(arm.all.swaps.sameOrder).toBe(16);
    expect(arm.all.repeats.sameOrder).toBe(16);
  }
  expect(JSON.stringify(results)).not.toMatch(/Tag:|Lunar|candidate|preferences|order":\[/);
});
it("keeps a timed-out arm in primary results, withholds incomplete pairs and preserves local fallback", async () => {
  const calls = (await echo()).map((c) =>
    c.policy === "adaptive" ? { ...c, draw: { failure: "timeout" as const } } : c,
  );
  const result = await tradeoffResults(calls);
  expect(result.adaptive.all).toEqual(result.local.all);
  expect(result.deployed.common.lists).toBe(0);
  expect(result.adaptive.common.swaps.pairs).toBe(0);
  expect(result.deployed.all.lists).toBe(32);
  const [first, ...others] = await echo();
  if (!first) throw Error("missing first call");
  await expect(tradeoffResults(others)).rejects.toThrow();
  await expect(tradeoffResults([...others, others[0] ?? first])).rejects.toThrow();
});
it("drops only the affected pairs in matched sensitivity when one draw times out", async () => {
  const calls = (await echo()).map((c, i) =>
    i === 0 ? { ...c, draw: { failure: "timeout" as const } } : c,
  );
  const result = await tradeoffResults(calls);
  expect(result.deployed.common.lists).toBe(31);
  expect(result.adaptive.common.swaps.pairs).toBe(15);
  expect(result.adaptive.common.repeats.pairs).toBe(15);
  expect(result.local.all.repeats.sharedTitles).toBe(96);
});
