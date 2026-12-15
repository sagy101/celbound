import { expect, it } from "vitest";
import { compareInputs } from "./inputs";
import { freeze } from "./snapshot";
import { sample } from "./synthetic";

it("separates a repeated baseline from new evidence and a skipped edition", async () => {
  const original = sample();
  const s = {
    ...original,
    context: { "Tag: Quiet": 10 },
    events: [],
    candidates: original.candidates.map((c) => ({ ...c, recommended: c.id === 1 })),
  };
  const richer = {
    ...s,
    caseId: 2,
    candidates: s.candidates.map((c) => (c.id === 1 ? { ...c, connection: "finished" } : c)),
  };
  const data = freeze([s, richer, { ...s, caseId: 3, candidates: [] }]);
  const result = await compareInputs(data);
  expect(result).toMatchObject({
    apiCalls: 0,
    costUsd: 0,
    ballots: 2,
    distinctRequests: {
      deployed: 1,
      relevant: 1,
      signed: 1,
      aligned: 1,
      strength: 1,
      support: 1,
      trend: 1,
      relevance: 1,
      connection: 2,
    },
    cases: [
      {
        evidence: {
          nonzeroStrength: 1,
          knownSupport: 0,
          knownSource: 0,
          knownTrend: 0,
          recommended: 1,
          knownConnection: 0,
          distinctWeights: 1,
        },
      },
      { evidence: { recommended: 1, knownConnection: 1 } },
      { skipped: "no eligible ballot" },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(
    /Tag:|Quiet|finished|tmdbId|caseId|cutoff|[a-f0-9]{32}/,
  );
});

it("measures support and trends only on selected preferences and weights on printed traits", async () => {
  const s = sample();
  const events = [1, 2, 3, 4].map((family) => ({
    ...s.events[0],
    key: "private-" + String(family),
    family,
    at: s.cutoff - (family < 3 ? 10 : 100) * 86400000,
  }));
  const candidates = s.candidates.map((c) => ({
    ...c,
    features: { "Tag: A": 1, "Tag: B": 0.75, "Tag: Hidden": 0.001 },
  }));
  const result = await compareInputs(freeze([{ ...s, events, candidates }]));
  expect(result.cases).toMatchObject([
    {
      evidence: {
        knownTrend: 1,
        knownSupport: 1,
        knownSource: 1,
        distinctWeights: 2,
        knownConnection: 0,
        recommended: 0,
      },
    },
  ]);
  expect(JSON.stringify(result)).not.toMatch(/private|Tag:|manual|steady/);
});

it("distinguishes repeated family support from consistent source evidence", async () => {
  const s = sample();
  const original = s.events[0];
  if (!original) throw Error("Missing sample event");
  const events = [
    { ...original, family: 1 },
    { ...original, family: 1, key: "opposite", weight: -1, at: s.cutoff - 500 },
  ];
  const report = await compareInputs(freeze([{ ...s, events }]));
  expect(report.cases).toMatchObject([
    { evidence: { knownSource: 0, knownSupport: 1, nonzeroStrength: 0, knownTrend: 0 } },
  ]);
});

it("counts dated rating pairs before publication even when there are no MAL matches", async () => {
  const s = sample();
  s.library = [201];
  s.dismissed = [2];
  s.sequels = [3];
  s.stale = [4];
  const old = freeze([s]);
  expect(await compareInputs(old)).toMatchObject({
    ratings: {
      contenders: 9,
      anilistDated: 0,
      anilistUndated: 9,
      mal: 0,
      pairs: 0,
      completeEditions: 0,
    },
  });
  const mal = { mean: 8.45, votes: 15433, at: s.cutoff };
  s.candidates = s.candidates.map((c) => ({
    ...c,
    mal,
    ...(c.id !== 4 ? { anilistAt: s.cutoff } : {}),
  }));
  const partial = freeze([s]);
  s.candidates = s.candidates.map((c) => ({ ...c, anilistAt: s.cutoff }));
  const full = freeze([s]);
  s.stale = s.candidates.map((c) => c.id);
  const unpublishable = freeze([s]);
  const combined = await compareInputs(old, partial, full, unpublishable);
  expect(combined).toMatchObject({
    ratings: {
      contenders: 36,
      anilistDated: 26,
      anilistUndated: 10,
      mal: 27,
      pairs: 26,
      completeEditions: 1,
    },
  });
  expect(JSON.stringify(combined)).not.toMatch(/15433|8\.45|anilistAt|caseId/);
});

it("counts missing scores separately from undated scores even without a Claude ballot", async () => {
  const s = sample();
  s.events = [];
  s.candidates = s.candidates
    .slice(0, 2)
    .map((c) =>
      c.id === 1
        ? { ...c, quality: 0, mal: { at: s.cutoff, mean: 8, votes: 10 } }
        : { ...c, anilistAt: s.cutoff },
    );
  expect(await compareInputs(freeze([s]))).toMatchObject({
    ballots: 0,
    ratings: {
      contenders: 2,
      anilistDated: 1,
      anilistUndated: 0,
      mal: 1,
      pairs: 0,
      completeEditions: 0,
    },
  });
});

it("detects a newly visible match even when distinct requests and trait coverage stay equal", async () => {
  const s = sample();
  const tags = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => ["Tag: Filler " + String(i), 1]),
  );
  function file(extra: number) {
    const candidates = s.candidates.map((c) =>
      c.id === 2 ? { ...c, features: { ...tags, "Tag: Quiet": extra } } : c,
    );
    return freeze([{ ...s, candidates }]);
  }
  const unchanged = file(0);
  const buried = file(0.2);
  const original = await compareInputs(unchanged);
  const altered = await compareInputs(buried);
  expect(original.distinctRequests).toEqual(altered.distinctRequests);
  expect(original.cases).toEqual(altered.cases);
  const combined = await compareInputs(unchanged, buried, buried, freeze([{ ...s, events: [] }]));
  expect(combined.ballots).toBe(3);
  const aligned = (report: typeof original) =>
    report.pairedRequests.find((p) => p.incumbent === "signed" && p.challenger === "aligned");
  expect(aligned(original)).toMatchObject({ changedRequests: 0, changedBallots: 0 });
  expect(aligned(altered)).toMatchObject({ changedRequests: 1, changedBallots: 1 });
  expect(aligned(combined)).toMatchObject({
    changedRequests: 2,
    changedBallots: 2,
    changedPrompts: 0,
    changedSettings: 0,
  });
});

it("separates ballot, instruction and configuration changes before any trial", async () => {
  const s = sample();
  const available = Array.from({ length: 16 }, (_, i) => "Tag: Visible " + String(i));
  s.context = {
    ...Object.fromEntries(available.map((key) => [key, 3])),
    "Tag: Off-list": 10,
    "Tag: Avoid": -1,
  };
  s.events = [1, 2, 3, 4].map((family) => ({
    key: String(family),
    source: "vote",
    family,
    at: s.cutoff - (family < 3 ? 10 : 100) * 86400000,
    features: { "Tag: Visible 0": 1 },
    weight: 4,
  }));
  for (const [i, c] of s.candidates.entries()) {
    c.features =
      i === 0
        ? { "Tag: Avoid": 1 }
        : Object.fromEntries(available.slice((i - 1) * 2, i * 2).map((key) => [key, 0.75]));
    if (i === 1) {
      c.recommended = true;
      c.connection = "finished";
    }
  }
  const { pairedRequests } = await compareInputs(freeze([s]));
  const pair = (incumbent: string, challenger: string) =>
    pairedRequests.find((row) => row.incumbent === incumbent && row.challenger === challenger);
  const ballot = { changedRequests: 1, changedBallots: 1, changedPrompts: 0, changedSettings: 0 };
  expect(pair("deployed", "relevant")).toMatchObject(ballot);
  expect(pair("relevant", "signed")).toMatchObject(ballot);
  expect(pair("signed", "aligned")).toMatchObject({ changedRequests: 0, changedBallots: 0 });
  expect(pair("deployed", "rubric")).toMatchObject({
    ...ballot,
    changedBallots: 0,
    changedPrompts: 1,
  });
  expect(pair("rubric", "strength")).toMatchObject(ballot);
  expect(pair("strength", "support")).toMatchObject(ballot);
  expect(pair("support", "trend")).toMatchObject(ballot);
  expect(pair("rubric", "relevance")).toMatchObject(ballot);
  expect(pair("relevance", "connection")).toMatchObject(ballot);
  const settings = { ...ballot, changedBallots: 0, changedSettings: 1 };
  expect(pair("deployed", "medium")).toMatchObject(settings);
  expect(pair("deployed", "long")).toMatchObject(settings);
  expect(pair("long", "adaptive")).toMatchObject(settings);
  expect(pair("adaptive", "adaptiveMedium")).toMatchObject(settings);
  expect(pair("adaptiveMedium", "sonnetMedium")).toMatchObject(settings);
  expect(pair("adaptive", "sonnet")).toMatchObject(settings);
  expect(pair("sonnet", "sonnetMedium")).toMatchObject(settings);
});

it("flags a missing family even when the selected support and trend still have labels", async () => {
  const s = sample();
  const day = 86400000;
  const events = [120, 120, 120, 30, 30, 30].map((age, i) => ({
    ...s.events[0],
    key: "private-" + String(i),
    family: 7100000 + i,
    at: s.cutoff - age * day,
    weight: i === 5 ? -4 : 4,
  }));
  const partial = events.map((e) => (e.weight < 0 ? { ...e, family: undefined } : e));
  const result = await compareInputs(
    freeze([{ ...s, events }]),
    freeze([{ ...s, events: partial }]),
  );
  const known = { knownSupport: 1, knownTrend: 1 };
  expect(result.cases).toMatchObject([
    {
      evidence: {
        ...known,
        completeSupport: 1,
        completeTrend: 1,
        supportWithMissingFamily: 0,
        trendWithMissingFamily: 0,
      },
    },
    {
      evidence: {
        ...known,
        completeSupport: 0,
        completeTrend: 0,
        supportWithMissingFamily: 1,
        trendWithMissingFamily: 1,
      },
    },
  ]);
  expect(JSON.stringify(result)).not.toMatch(/710000|private-|Tag:|falling|steady/);
});

it("checks only active signals in the appropriate window and distinguishes sparse history", async () => {
  const s = sample();
  const event = s.events[0];
  if (!event) throw Error("Missing sample event");
  const day = 86400000;
  const original = [1, 2, 3, 4].map((family) => ({
    ...event,
    family,
    key: String(family),
    at: s.cutoff - (family < 3 ? 10 : 100) * day,
  }));
  const boundary = { ...event, at: s.cutoff - 365 * day };
  const cases = [
    [event],
    original.slice(0, 2),
    [...original, boundary],
    [...original, { ...boundary, at: boundary.at + 1 }],
    [
      ...original,
      { ...event, weight: 0 },
      { ...event, key: "zero", features: { "Tag: Quiet": 0 } },
      { ...event, key: "off-list", features: { "Tag: Other": 0.0001 } },
    ],
  ];
  const result = await compareInputs(
    freeze(cases.map((events, i) => ({ ...s, events, caseId: i + 1 }))),
  );
  const clean = {
    completeSupport: 1,
    completeTrend: 1,
    supportWithMissingFamily: 0,
    trendWithMissingFamily: 0,
  };
  const missing = {
    completeSupport: 0,
    completeTrend: 0,
    supportWithMissingFamily: 1,
    trendWithMissingFamily: 1,
  };
  expect(result.cases).toMatchObject([
    { evidence: { ...missing, knownSupport: 0, knownTrend: 0 } },
    { evidence: { ...clean, completeTrend: 0 } },
    { evidence: { ...clean, completeSupport: 0, supportWithMissingFamily: 1 } },
    { evidence: missing },
    { evidence: clean },
  ]);
});
