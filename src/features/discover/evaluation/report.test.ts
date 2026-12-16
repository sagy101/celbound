import { describe, expect, it } from "vitest";
import { replay } from "./replay";
import { report } from "./report";
import { markdown } from "./report-markdown";
import { digest, freeze } from "./snapshot";
import { examples, examplesOutcomes, sample, sampleOutcomes } from "./synthetic";

describe.each([
  { name: "replay", run: replay },
  { name: "report", run: report },
])("$name", ({ run }) => {
  it("uses the same invocation-time labels for scores, feedback and the original hash", async () => {
    const input = freeze([sample()]);
    const { outcomes, sha256 } = sampleOutcomes(input);
    // Preserve the caller’s key order in the checksum, even when parsing reorders it.
    const labels = { outcomes, sha256 };
    const expected = await run(input, labels);
    expect(expected.outcomesHash).toBe(digest(labels));
    const row = outcomes[0];
    if (!row?.start) throw Error("Missing first start");
    const pending = run(input, labels);
    row.start = null;
    await expect(pending).resolves.toEqual(expected);
  });

  it("keeps the original manifest and its digest throughout scoring", async () => {
    const input = freeze([sample()]);
    const labels = sampleOutcomes(input);
    const expected = await run(input, labels);
    const first = input.cases[0];
    if (!first) throw Error("Missing snapshot");
    const pending = run(input, labels);
    first.stale.push(1);
    input.sha256 = "0".repeat(64);
    await expect(pending).resolves.toEqual(expected);
  });
});

it("separates missing evidence, ranking losses and fallbacks on the same starts", async () => {
  const input = freeze(examples());
  const data = examplesOutcomes(input);
  const result = await report(input, data);
  expect(result).toMatchObject({
    coverage: { snapshots: 4, noStart: 1, missingMapping: 1, shortlisted: 2 },
    pairedLocal: { count: 2, mrr: 0.75 },
    replayed: { count: 2, hits: 0.75, mrr: 0.5 },
    paired: { wins: 0, losses: 1, ties: 1, deltaMRR: -0.25 },
    orders: {
      draws: 3,
      valid: 2,
      used: 2,
      unchanged: 2,
      fallbacks: 1,
      timeout: 1,
      casesWithUsedOrders: 1,
      alwaysUnchanged: 0,
      shownWithUsedOrders: 12,
      sharedWithLocal: 7,
    },
    uncertainty: { groups: 1, interval: null },
    verdict: "inconclusive",
  });
  expect(result.feedback.find((entry) => entry.withheld === "manual")?.updated.count).toBe(2);
  expect(markdown(result)).toContain("2 starts");
  expect(markdown(result)).toContain("-0.250");
  expect(markdown(result)).toContain("1 timeout");
  expect(markdown(result)).toContain(
    "Of 12 slots shown using recorded orders, 7 also appeared locally",
  );
  expect(markdown(result)).toContain("Recorded model cost and latency are unavailable");
});

it("separates valid orders losing their second pick from actual fallbacks", async () => {
  const s = sample();
  const input = freeze([{ ...s, stale: s.candidates.slice(1).map((c) => c.id) }]);
  const data = sampleOutcomes(input);
  const row = data.outcomes[0];
  if (!row) throw Error("missing example");
  row.draws.push({ failure: "timeout" });
  const summary = await report(input, data);
  expect(summary).toMatchObject({
    orders: {
      draws: 2,
      valid: 1,
      used: 0,
      uncredited: 1,
      fallbacks: 1,
      timeout: 1,
      casesWithUsedOrders: 0,
      shownWithUsedOrders: 0,
    },
    replayed: { count: 1, mrr: 1 },
    usedOrders: null,
  });
  expect(markdown(summary)).toContain("1 order lost credit");
});

it("shows missing comparisons explicitly without inventing zeroes", async () => {
  const input = freeze([sample()]);
  const data = sampleOutcomes(input);
  const row = data.outcomes[0];
  if (!row) throw Error("missing example");
  row.draws = [];
  const local = await report(input, data);
  expect(local.personalized.mrr).toBe(1);
  expect(local.paired).toBeNull();
  expect(local.uncertainty).toMatchObject({ groups: 0, interval: null });
  expect(markdown(local)).toContain("No paired starts");
  row.start = null;
  const none = await report(input, data);
  expect(none.personalized.mrr).toBeNull();
  expect(markdown(none)).toContain("| Local personalized | 0 | — | — | — |");
  expect(markdown(none)).not.toMatch(/NaN|Infinity/);
});

function separateEditions(gapDays: number) {
  const s = sample();
  const later = {
    ...s,
    cutoff: s.cutoff + gapDays * 86400000,
    caseId: 2,
    candidates: s.candidates.map((c) => ({ ...c, id: c.id + 100, tmdbId: c.id + 500 })),
  };
  const input = freeze([s, later]);
  const data = sampleOutcomes(input);
  const row = data.outcomes[1];
  if (!row?.start) throw Error("missing example");
  row.start.id = 101;
  row.draws = [{ order: Array.from({ length: 12 }, (_, i) => 12 - i) }];
  return { input, data };
}

it("resamples disjoint blocks deterministically and never splits overlapping windows", async () => {
  const { input, data } = separateEditions(15);
  const result = await report(input, data);
  expect(result.uncertainty).toMatchObject({ groups: 2, interval: { low: -1, high: 0 } });
  expect(result.paired?.deltaMRR).toBe(-0.5);
  expect(markdown(result)).toContain("[-1.000, 0.000]");
  expect(await report(input, data)).toEqual(result);
  const close = separateEditions(13);
  expect((await report(close.input, close.data)).uncertainty.groups).toBe(1);
});

it("keeps canonical aliases together and limits paired comparisons to starts with recorded orders", async () => {
  const { input, data } = separateEditions(15);
  const alias = input.cases[1]?.candidates[3];
  if (!alias) throw Error("missing candidate");
  alias.tmdbId = 204;
  const shared = freeze(input.cases);
  const outcomes = { ...data, sha256: shared.sha256 };
  const result = await report(shared, outcomes);
  expect(result.uncertainty).toMatchObject({ groups: 1, interval: null });
  const second = outcomes.outcomes[1];
  if (!second) throw Error("missing example");
  second.draws = [];
  const limited = await report(shared, outcomes);
  expect(limited).toMatchObject({
    orders: { casesWithUsedOrders: 1, alwaysUnchanged: 1 },
    personalized: { count: 2 },
    pairedLocal: { count: 1 },
    replayed: { count: 1 },
    paired: { wins: 0, ties: 1, losses: 0 },
  });
});

it("does not count local fallbacks as successful orders or evidence of model agreement", async () => {
  const input = freeze([sample()]);
  const data = sampleOutcomes(input);
  const row = data.outcomes[0];
  if (!row) throw Error("missing example");
  row.draws = [{ failure: "timeout" }, { failure: "budget" }];
  expect(await report(input, data)).toMatchObject({
    orders: {
      draws: 2,
      valid: 0,
      used: 0,
      fallbacks: 2,
      unchanged: 2,
      casesWithUsedOrders: 0,
      alwaysUnchanged: 0,
      sharedWithLocal: 0,
      shownWithUsedOrders: 0,
    },
    usedOrders: null,
    replayed: { count: 1, hits: 1 },
    paired: { ties: 1 },
  });
});

it("counts identical fifth-place fallbacks and equal mixed ranks as exact ties", async () => {
  const { input, data } = separateEditions(15);
  const [first, second] = data.outcomes;
  const fifth = input.slots[0]?.[4],
    runnerUp = input.slots[1]?.[1];
  if (!first?.start || !second?.start || !fifth || !runnerUp)
    throw Error("missing fixture targets");
  first.start.id = fifth;
  first.draws = [{ failure: "timeout" }, { failure: "timeout" }, { failure: "timeout" }];
  second.start.id = runnerUp;
  // One first and three thirds average exactly the same reciprocal rank as second place.
  const tail = Array.from({ length: 9 }, (_, i) => i + 4);
  const promoted = { order: [2, 1, 3, ...tail] };
  const third = { order: [1, 3, 2, ...tail] };
  second.draws = [promoted, third, third, third];
  const tied = await report(input, data);
  expect(tied).toMatchObject({
    orders: { timeout: 3, used: 4 },
    pairedLocal: { count: 2, mrr: 0.35 },
    paired: { wins: 0, losses: 0, ties: 2, deltaMRR: 0 },
    uncertainty: { groups: 2, interval: { low: 0, high: 0 } },
  });
  // Three fallbacks carry the same case weight as a single successful draw.
  second.draws = [promoted];
  expect((await report(input, data)).paired).toEqual({
    wins: 1,
    losses: 0,
    ties: 1,
    deltaMRR: 0.25,
  });
  second.start = null;
  const onlyFallbacks = await report(input, data);
  expect(onlyFallbacks.replayed?.mrr).toBe(onlyFallbacks.pairedLocal?.mrr);
  expect(onlyFallbacks.paired).toEqual({ wins: 0, losses: 0, ties: 1, deltaMRR: 0 });
});

it("distinguishes the fixed initial profile from dropping dated signals", async () => {
  const input = freeze(examples());
  const result = await report(input, examplesOutcomes(input));
  expect(result.fixedProfile.coverage).toEqual({
    baselineSnapshots: 1,
    overlappingSnapshots: 0,
    laterSnapshots: 3,
    noStart: 1,
    unpublishableStart: 1,
    publishableStarts: 1,
  });
  expect(markdown(result)).toContain("Fixed starting profile");
  expect(markdown(result)).toContain("1 paired start");
});

it("explains a conflicting starting profile while keeping the individual feedback results", async () => {
  const first = sample();
  const input = freeze([
    first,
    { ...first, caseId: 2, context: { "Tag: Quiet": -16 } },
    { ...first, caseId: 3, cutoff: first.cutoff + 20 * 86400000 },
  ]);
  const labels = sampleOutcomes(input);
  for (const row of labels.outcomes) if (row.caseId !== 3) row.start = null;
  const result = await report(input, labels);
  expect(result.feedback.find((entry) => entry.withheld === "manual")?.updated.count).toBe(1);
  expect(result.personalized.count).toBe(1);
  expect(markdown(result)).toContain("The earliest publications disagree");
  expect(markdown(result)).not.toContain("The updated profile won");
});
