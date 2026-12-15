import { expect, it } from "vitest";
import { feedback } from "./feedback";
import { freeze, type Snapshot } from "./snapshot";
import { examples, examplesOutcomes, sample, sampleOutcomes } from "./synthetic";

type Signal = Snapshot["events"][number]["source"];
function event(source: Signal, weight: number) {
  return {
    source,
    key: source,
    at: sample().cutoff,
    features: { "Tag: Quiet": 1 },
    weight,
  };
}
async function run(s: Snapshot) {
  const input = freeze([s]);
  return feedback(input, sampleOutcomes(input));
}
const hit = { count: 1, hits: 1, topOne: 1, mrr: 1 };
const miss = { count: 1, hits: 0, topOne: 0, mrr: 0 };

it.each([
  ["manual", 8],
  ["add", 1],
  ["dismiss", -4],
  ["vote", -7],
] as const)("holds context fixed when withholding %s", async (signal, weight) => {
  const positive = weight > 0;
  const result = await run({
    ...sample(),
    context: { "Tag: Quiet": positive ? 0 : 1 },
    events: [event(signal, weight)],
  });
  expect(result.comparisons.map((c) => c.withheld)).toEqual([
    "all",
    "manual",
    "vote",
    "dismiss",
    "add",
    "finished",
    "early_drop",
  ]);
  for (const row of result.comparisons) {
    if (row.withheld === "all" || row.withheld === signal) {
      expect(row).toMatchObject({
        updated: positive ? hit : miss,
        without: positive ? miss : hit,
        wins: Number(positive),
        losses: Number(!positive),
        ties: 0,
        deltaMRR: positive ? 1 : -1,
        deltaHitRate: positive ? 1 : -1,
      });
    } else {
      expect(row).toMatchObject({
        evidence: "no dated signal",
        updated: { count: 0, hits: null },
        without: { count: 0, hits: null },
        deltaMRR: null,
        deltaHitRate: null,
      });
    }
  }
});

it("removes only the named source and keeps contradicting signals", async () => {
  const result = await run({
    ...sample(),
    events: [event("manual", 4), event("vote", -7)],
  });
  expect(result.comparisons).toMatchObject([
    { withheld: "all", updated: miss, without: miss, ties: 1 },
    { withheld: "manual", ties: 1 },
    { withheld: "vote", losses: 1, without: hit },
    { withheld: "dismiss", snapshotsWithSignal: 0 },
    { withheld: "add", snapshotsWithSignal: 0 },
    { withheld: "finished", snapshotsWithSignal: 0 },
    { withheld: "early_drop", snapshotsWithSignal: 0 },
  ]);
});

it("decays a dated negative against an undated preference at the snapshot cutoff", async () => {
  const vote = event("vote", -7);
  const s = { ...sample(), context: { "Tag: Quiet": 4 }, events: [vote] };
  expect((await run(s)).comparisons[0]).toMatchObject({ updated: miss, without: hit });
  vote.at -= 365 * 86400000;
  expect((await run(s)).comparisons[0]).toMatchObject({ updated: hit, without: hit });
});

it("scores one pair per eligible start, excluding retrieval misses and no-start windows", async () => {
  const input = freeze(examples());
  const result = await feedback(input, examplesOutcomes(input));
  expect(result.coverage).toEqual({
    snapshots: 4,
    noStart: 1,
    unpublishableStart: 1,
    publishableStarts: 2,
    withoutDatedFeedback: 1,
  });
  expect(result.comparisons[0]).toMatchObject({
    snapshotsWithSignal: 3,
    updated: { count: 2 },
    without: { count: 2 },
    wins: 1,
    losses: 1,
  });
});

it("reports missing paired evidence when a known start is stale or no dated event exists", async () => {
  const stale = await run({ ...sample(), stale: [1] });
  expect(stale.comparisons[0]).toMatchObject({ evidence: "no publishable start", deltaMRR: null });
  const cold = await run({ ...sample(), events: [] });
  expect(cold.comparisons[0]).toMatchObject({ evidence: "no dated signal", deltaMRR: null });
});

it("keeps a start outside the updated shortlist in the denominator", async () => {
  const s = sample();
  const candidates = Array.from({ length: 40 }, (_, i) => ({
    id: i + 1,
    tmdbId: 100 + i,
    genres: [],
    features: { ["Tag: " + (i === 0 ? "Quiet" : String(i))]: 1 },
    quality: i + 40,
    popularity: 100,
    recommended: false,
  }));
  const result = await run({ ...s, candidates, events: [event("dismiss", -4)] });
  expect(result.comparisons[0]).toMatchObject({
    updated: miss,
    without: miss,
    updatedShortlisted: 0,
    withoutShortlisted: 0,
    ties: 1,
  });
  const improved = await run({ ...s, candidates });
  expect(improved.comparisons[0]).toMatchObject({
    updated: hit,
    without: miss,
    updatedShortlisted: 1,
    withoutShortlisted: 0,
    wins: 1,
  });
});

it("rejects incomplete follow-up and duplicated outcomes before comparison", async () => {
  const input = freeze(examples());
  const data = examplesOutcomes(input);
  const first = data.outcomes[0],
    second = data.outcomes[1];
  if (!first?.start || !second?.start) throw Error("Missing synthetic starts");
  second.start.id = first.start.id;
  await expect(feedback(input, data)).rejects.toThrow(/repeated/);
  first.followedThrough -= 1;
  await expect(feedback(input, data)).rejects.toThrow(/follow-up/);
});

it("excludes inactive observations without suppressing opposing preferences", async () => {
  const inactive = [
    event("vote", 0),
    { ...event("dismiss", -4), features: {} },
    { ...event("add", 1), features: { "Tag: Quiet": 0 } },
  ];
  const empty = await run({ ...sample(), events: inactive });
  expect(empty.coverage.withoutDatedFeedback).toBe(1);
  for (const row of empty.comparisons) expect(row.snapshotsWithSignal).toBe(0);
  const mixed = await run({ ...sample(), events: [...inactive, event("manual", 7)] });
  expect(mixed.comparisons.map((row) => row.updated.count)).toEqual([1, 1, 0, 0, 0, 0, 0]);
  const opposed = await run({ ...sample(), events: [event("vote", -7), event("manual", 7)] });
  expect(opposed.comparisons[0]).toMatchObject({ snapshotsWithSignal: 1, ties: 1 });
});

it.each([0, 1])(
  "isolates explicit finishes and early drops while keeping other evidence and context %i",
  async (context) => {
    const result = await run({
      ...sample(),
      context: { "Tag: Quiet": context },
      events: [
        { ...event("manual", 4), key: "a", manualKind: "finished" },
        { ...event("manual", -3), key: "b", manualKind: "early_drop" },
        event("manual", 1),
        event("dismiss", -2),
      ],
    });
    const updated = context ? hit : miss;
    const row = (kind: string) => result.comparisons.find((c) => c.withheld === kind);
    expect(row("manual")).toMatchObject({ updated, without: miss });
    expect(row("finished")).toMatchObject({ updated, without: miss, wins: context });
    expect(row("early_drop")).toMatchObject({ updated, without: hit, losses: 1 - context });
  },
);

it.each([
  ["finished", 4, -3],
  ["early_drop", -3, 3],
] as const)(
  "keeps a matching unclassified weight when withholding %s",
  async (manualKind, weight, context) => {
    const result = await run({
      ...sample(),
      context: { "Tag: Quiet": context },
      events: [
        { ...event("manual", weight), key: "classified", manualKind },
        event("manual", weight),
      ],
    });
    expect(result.comparisons.find((c) => c.withheld === manualKind)).toMatchObject({
      snapshotsWithSignal: 1,
      ties: 1,
    });
    expect(result.comparisons.find((c) => c.withheld === "manual")).toMatchObject({ ties: 0 });
  },
);

it("keeps unclassified and irrelevant manual events out of narrower cohorts", async () => {
  const result = await run({
    ...sample(),
    events: [
      event("manual", 4),
      { ...event("manual", -3), key: "unclassified" },
      { ...event("manual", -3), key: "empty", manualKind: "early_drop", features: {} },
    ],
  });
  for (const kind of ["finished", "early_drop"]) {
    expect(result.comparisons.find((c) => c.withheld === kind)).toMatchObject({
      snapshotsWithSignal: 0,
      evidence: "no dated signal",
      deltaMRR: null,
    });
  }
});
