import { z } from "zod";
import { expect, it } from "vitest";
import { freeze, readFrozen, type Snapshot } from "./snapshot";
import { comparisonBallots, requestsFor } from "./inputs";
import { sample } from "./synthetic";

const day = 86400000;
const trait = "Tag: Quiet";
const cutoff = sample().cutoff;
const event = (family: number, age: number, weight: number, source = "vote") => ({
  key: "private-" + [family, age, weight].join("/"),
  source,
  family,
  features: { [trait]: 1 },
  at: cutoff - age * day,
  weight,
});

async function compare(events: object[], context: Snapshot["context"] = {}) {
  const input = freeze([{ ...sample(), events, context }]);
  const ballots = await comparisonBallots(readFrozen(JSON.stringify(input)));
  return (arm: Parameters<typeof requestsFor>[1]) => {
    const [row] = requestsFor(ballots, arm);
    if (!row) throw Error("Expected a shortlist");
    const { messages, ...settings } = row.request;
    const text = messages[0]?.content;
    if (!text) throw Error("Missing ranking input");
    expect(text).not.toMatch(/private-|family|cutoff|tmdbId|events|[0-9]{6}/);
    return { body: z.record(z.string(), z.json()).parse(JSON.parse(text)), settings };
  };
}

it("keeps candidate slots and the rubric fixed as support and then trend are added", async () => {
  const run = await compare([
    event(911111, 5, 7),
    event(2, 0, 7),
    event(3, 90, 7),
    event(4, 200, 7),
  ]);
  const base = run("rubric");
  const preference = { trait, strength: 5 };
  expect(run("strength")).toEqual({ ...base, body: { ...base.body, preferences: [preference] } });
  const enriched = { ...preference, support: "medium", evidence: "vote" };
  expect(run("support")).toEqual({ ...base, body: { ...base.body, preferences: [enriched] } });
  expect(run("trend")).toEqual({
    ...base,
    body: { ...base.body, preferences: [{ ...enriched, trend: "steady" }] },
  });
});

it("does not turn aliases, repeat views, zero relevance or cleared votes into independent support", async () => {
  const run = await compare([
    event(42, 1, -7),
    event(42, 3, -7),
    event(42, 104, -7),
    event(9, 4, 0),
    { ...event(7, 4, 7), features: { [trait]: 0 } },
  ]);
  expect(run("trend").body).toMatchObject({
    preferences: [{ trait, strength: -5, support: "low", evidence: "vote", trend: "unknown" }],
  });
});

it.each([1, -1])(
  "retains a reversal (%i) even when long-term signals conflict",
  async (direction) => {
    const run = await compare([
      event(1, 5, 7 * direction),
      event(2, 89, 7 * direction),
      event(3, 90, -7 * direction),
      event(4, 364, -7 * direction),
      event(5, 365, 7 * direction),
    ]);
    expect(run("trend").body).toMatchObject({
      preferences: [
        {
          trait,
          strength: 0,
          support: "high",
          evidence: "mixed",
          trend: direction > 0 ? "rising" : "falling",
        },
      ],
    });
  },
);

it("keeps undated context and ungrouped observations out of confidence and trend", async () => {
  const run = await compare(sample().events, { [trait]: 2 });
  expect(run("trend").body).toMatchObject({
    preferences: [
      {
        trait,
        support: "unknown",
        evidence: "manual",
        trend: "unknown",
      },
    ],
  });
  const contextOnly = await compare([], { [trait]: -0.25 });
  expect(contextOnly("trend").body).toMatchObject({
    preferences: [
      {
        trait,
        strength: 0,
        support: "unknown",
        evidence: "unknown",
        trend: "unknown",
      },
    ],
  });
});

it("honors explicit finish and early drop evidence and rejects incompatible labels", async () => {
  for (const [manualKind, weight] of [
    ["finished", 4],
    ["early_drop", -3],
  ] as const) {
    const record = { ...event(1, 0, weight, "manual"), manualKind };
    const run = await compare([record]);
    expect(run("support").body).toMatchObject({ preferences: [{ trait, evidence: manualKind }] });
    expect(() => freeze([{ ...sample(), events: [{ ...record, weight: -weight }] }])).toThrow();
    expect(() => freeze([{ ...sample(), events: [{ ...record, source: "vote" }] }])).toThrow();
  }
});

it("reports conflicting historical context without inventing an extra family", async () => {
  const run = await compare([event(3, 0, 7)], { [trait]: -4 });
  expect(run("trend").body).toMatchObject({
    preferences: [
      {
        trait,
        evidence: "mixed",
        support: "low",
        strength: 0,
        trend: "unknown",
      },
    ],
  });
});

it("preserves family direction when the same group has several seasons", async () => {
  const run = await compare([
    event(1, 1, 7),
    event(1, 2, 7),
    event(1, 3, 7),
    event(1, 4, 7),
    event(2, 6, -7),
    event(3, 150, -7),
    event(4, 150, 7),
  ]);
  expect(run("trend").body).toMatchObject({ preferences: [{ trend: "steady" }] });
});

it("uses the largest decayed trait contribution for the evidence label", async () => {
  const vote = { ...event(6, 680, 7), features: { [trait]: 0.01 } };
  const finishes = Array.from({ length: 5 }, (_, i) => ({
    ...event(i + 1, 1, 4, "manual"),
    manualKind: "finished",
  }));
  for (const signals of [
    [vote, ...finishes],
    [...finishes, vote],
  ]) {
    const run = await compare(signals);
    expect(run("support").body).toMatchObject({ preferences: [{ evidence: "finished" }] });
  }
  const undated = await compare([vote], { [trait]: 24 });
  expect(undated("support").body).toMatchObject({ preferences: [{ evidence: "unknown" }] });
});

it.each([
  [2, 100, 19, "rising"],
  [100, 2, 19, "falling"],
  [2, 100, 20, "steady"],
] as const)(
  "compares family means at the exact trend threshold (%i, %i, %i)",
  async (a, b, positive, trend) => {
    const run = await compare([
      ...Array.from({ length: 14 }, (_, i) => event(i + 1, a, i < 13 ? 7 : -7)),
      ...Array.from({ length: 28 }, (_, i) => event(i + 15, b, i < positive ? 7 : -7)),
    ]);
    expect(run("trend").body).toMatchObject({ preferences: [{ trend }] });
  },
);

it.each([
  ["add", -7],
  ["dismiss", 7],
] as const)("rejects a sign reversal for %s before disclosing feedback", async (source, weight) => {
  await expect(compare([event(1, 2, weight, source)])).rejects.toThrow(/feedback/);
  const cleared = await compare([event(1, 2, 0, source)], { [trait]: 1 });
  expect(cleared("support").body).toMatchObject({ preferences: [{ evidence: "unknown" }] });
});

it("treats matching contributions as uncertain regardless of addition order", async () => {
  const signals = [
    { ...event(1, 0, 7), features: { [trait]: 0.92 } },
    ...[0.51, 0.51, 0.59].map((relevance, i) => ({
      ...event(i + 2, 0, 4, "manual"),
      manualKind: "finished",
      features: { [trait]: relevance },
    })),
  ];
  for (const rows of [signals, signals.toReversed()]) {
    const run = await compare(rows);
    expect.soft(run("support").body).toMatchObject({ preferences: [{ evidence: "unknown" }] });
  }
});
