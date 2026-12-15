import { beforeAll, expect, it } from "vitest";
import { rivalSwaps } from "./rival-swaps";

let result: Awaited<ReturnType<typeof rivalSwaps>>;
beforeAll(async () => {
  result = await rivalSwaps();
}, 30_000);

it("pairs each fictional target with every other slot, counting the local baseline once per case", () => {
  expect(result).toMatchObject({
    sha256: "fe90266dfb4241bf1d39038f856d59175e974113e27915245f9d8d28ece08962",
    cases: 12,
    catalogs: 8,
    comparisons: 306,
    local: { first: 4, visible: 6, checks: 612, changedOrder: 0 },
  });
  expect(result.local.mrr).toBeCloseTo(0.39167, 5);
});

it("reveals changes in the other five picks even when every signed winner stays first", () => {
  expect(result.signed).toEqual({
    rotation: { first: 306, visible: 306 },
    swap: { first: 306, visible: 306 },
    changedSets: 254,
    changedOrder: 264,
  });
});

it("loses some targets from the final six when negative preferences are withheld", () => {
  expect(result.positiveOnly).toEqual({
    rotation: { first: 250, visible: 272 },
    swap: { first: 233, visible: 247 },
    changedSets: 264,
    changedOrder: 276,
  });
});

it("keeps the ordered six identical when tied signed scores use original shortlist positions", () => {
  expect(result.canonical).toEqual({
    rotation: { first: 306, visible: 306 },
    swap: { first: 306, visible: 306 },
    changedSets: 0,
    changedOrder: 0,
  });
});
