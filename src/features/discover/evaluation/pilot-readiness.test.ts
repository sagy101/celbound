import { expect, it } from "vitest";
import { pilot } from "./pilot";
import { pilotReadiness } from "./pilot-readiness";
import { freeze, windowMs, type Snapshot } from "./snapshot";
import { sample } from "./synthetic";

function edition(i: number, series: number[], gap = windowMs + 1): Snapshot {
  const s = sample();
  const model = s.candidates[0];
  if (!model) throw Error("Missing fictional candidate");
  return {
    ...s,
    caseId: 500 + i,
    cutoff: s.cutoff + i * gap,
    events: [],
    context: { "Tag: Quiet": 2 },
    candidates: series.map((tmdbId, j) => ({
      ...model,
      id: 10000 + i * 100 + j,
      tmdbId,
      genres: [String(j)],
    })),
  };
}

async function diagnose(cases: Snapshot[]) {
  const { manifest } = await pilot(cases.map((s) => freeze([s])));
  return pilotReadiness(manifest);
}

it("reports only aggregate counts after skipping cold requests and collapsing aliases", async () => {
  const first = edition(0, [1, 2]);
  const alias = edition(1, [1, 2]);
  const cold = { ...edition(2, [4, 5]), context: {} };
  expect(await diagnose([cold, alias, first])).toEqual({
    version: 1,
    included: 1,
    remaining: 19,
    distinctDeployedRequests: 1,
    publishableSeries: 2,
    startUpperBound: 1,
    groupsIfAllScoreIgnoringFamilies: 1,
    familyEvidence: "unverified",
  });
});

it.each([
  [43200000, 1],
  [windowMs + 1, 20],
])(
  "keeps one anonymous request distinct from twenty different catalogs at gap %i",
  async (gap, groups) => {
    const cases = Array.from({ length: 21 }, (_, i) => edition(i, [i * 2 + 1, i * 2 + 2], gap));
    expect(await diagnose(cases.reverse())).toMatchObject({
      included: 20,
      remaining: 0,
      distinctDeployedRequests: 1,
      publishableSeries: 40,
      startUpperBound: 20,
      groupsIfAllScoreIgnoringFamilies: groups,
      familyEvidence: "unverified",
    });
  },
);

it.each([12, 24])(
  "distinguishes changes in taste from independent starts on %i fixed series",
  async (size) => {
    const titles = Array.from({ length: size }, (_, i) => i + 1);
    const cases = Array.from({ length: 20 }, (_, i) => ({
      ...edition(i, titles),
      context: { "Tag: Quiet": Math.expm1((i + 1.5) / 10) },
    }));
    expect(await diagnose(cases)).toMatchObject({
      included: 20,
      distinctDeployedRequests: 20,
      startUpperBound: Math.min(size, 20),
      groupsIfAllScoreIgnoringFamilies: size < 20 ? null : 1,
    });
  },
);

it("checks competing series after publication exclusions, including choices beyond slot 30", async () => {
  const first = edition(
    0,
    Array.from({ length: 31 }, (_, i) => i + 1),
  );
  const slots = freeze([first]).slots[0];
  if (!slots) throw Error("Missing shortlist");
  first.stale = slots;
  const remaining = first.candidates.find((c) => !slots.includes(c.id));
  if (!remaining?.tmdbId) throw Error("Missing off-ballot title");
  const second = edition(1, [remaining.tmdbId, 99]);
  second.stale = [10101];
  const third = edition(2, [100, 101, 102]);
  expect(await diagnose([first, second, third])).toMatchObject({
    included: 3,
    publishableSeries: 4,
    startUpperBound: 2,
    groupsIfAllScoreIgnoringFamilies: null,
  });
});

it("refuses a changed manifest and an ineligible case instead of counting it", async () => {
  const first = edition(0, [1, 2]);
  const tampered = freeze([first]);
  tampered.sha256 = "0".repeat(64);
  await expect(pilotReadiness(tampered)).rejects.toThrow(/Changed snapshot/);
  await expect(pilotReadiness(freeze([{ ...first, context: {} }]))).rejects.toThrow(/eligible/);
});
