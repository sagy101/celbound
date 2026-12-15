import { expect, it } from "vitest";
import { feedback } from "./feedback";
import { freeze, type Snapshot } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

const day = 86400000;
const first = sample().cutoff;
const hit = { count: 1, hits: 1, topOne: 1, mrr: 1 };
const miss = { count: 1, hits: 0, topOne: 0, mrr: 0 };

function edition(caseId: number, days: number, vote?: number): Snapshot {
  const cutoff = first + days * day;
  const events: Snapshot["events"] =
    vote === undefined
      ? []
      : [
          {
            key: "changeable",
            source: "vote",
            at: cutoff,
            features: { "Tag: Quiet": 1 },
            weight: vote,
          },
        ];
  return { ...sample(), caseId, cutoff, events };
}

async function study(...rows: [Snapshot, number | null][]) {
  const input = freeze(rows.map(([s]) => s));
  const labels = sampleOutcomes(input);
  for (const [i, outcome] of labels.outcomes.entries()) {
    const target = rows[i]?.[1];
    if (target === undefined || !outcome.start) throw Error("Missing fixture");
    outcome.start = target === null ? null : { ...outcome.start, id: target };
    outcome.draws = [];
  }
  return (await feedback(input, labels)).fixedProfile;
}

it("uses equivalent earliest weights regardless of input order, labels or later revisions", async () => {
  const baseline = edition(7, 0, -7);
  const tied = { ...edition(3, 0), context: { "Tag: Quiet": -7, "Tag: Cleared": 0 } };
  const current = edition(6, 20, 7);
  const future = edition(1, 40, 7);
  const result = await study([current, 1], [baseline, null], [tied, 2], [future, null]);
  expect(result).toMatchObject({
    coverage: {
      baselineSnapshots: 2,
      laterSnapshots: 2,
      noStart: 1,
      unpublishableStart: 0,
      publishableStarts: 1,
    },
    updated: hit,
    fixed: miss,
    wins: 1,
    losses: 0,
    ties: 0,
    deltaMRR: 1,
    deltaHitRate: 1,
  });
  expect(
    await study([tied, null], [baseline, null], [current, 1], [edition(1, 40, -7), null]),
  ).toEqual(result);
  expect(JSON.stringify(result)).not.toMatch(/changeable|Quiet|caseId|tmdbId|features/);
});

it("withholds the fixed comparison when simultaneous starting profiles disagree", async () => {
  const positive = edition(7, 0, 7);
  const negative = edition(3, 0, -7);
  const current = edition(6, 20, 7);
  const result = await study([positive, null], [negative, null], [current, 1]);
  expect(result).toMatchObject({
    evidence: "ambiguous starting profile",
    coverage: { baselineSnapshots: 2, publishableStarts: 1, unpublishableStart: 0 },
    updated: { count: 0 },
    fixed: { count: 0 },
    deltaMRR: null,
    deltaHitRate: null,
  });
  expect(await study([negative, null], [positive, null], [current, 1])).toEqual(result);
});

it("freezes already decayed weights and initial context without importing later context", async () => {
  const baseline = edition(1, 0, 8);
  baseline.context = { "Tag: Quiet": -6 };
  const later = { ...baseline, caseId: 2, cutoff: first + 365 * day };
  expect(await study([baseline, null], [later, 1])).toMatchObject({
    updated: miss,
    fixed: hit,
    losses: 1,
    deltaMRR: -1,
  });
  const changed = { ...edition(2, 20), context: { "Tag: Quiet": 7 } };
  expect(
    await study([{ ...edition(1, 0), context: { "Tag: Quiet": -7 } }, null], [changed, 1]),
  ).toMatchObject({
    updated: hit,
    fixed: miss,
    wins: 1,
  });
});

it("keeps withdrawn feedback and unchanged cold profiles in the later denominator", async () => {
  for (const later of [edition(2, 20), edition(2, 20, 0)]) {
    expect(await study([edition(1, 0, 7), null], [later, 1])).toMatchObject({
      updated: miss,
      fixed: hit,
      losses: 1,
      deltaHitRate: -1,
    });
  }
  expect(await study([edition(1, 0), null], [edition(2, 20), 1])).toMatchObject({
    fixed: miss,
    updated: miss,
    ties: 1,
    deltaMRR: 0,
  });
});

it("replays current recommendation flags, catalog, exclusions and final stale checks in both arms", async () => {
  const baseline = edition(1, 0);
  baseline.library = [201];
  const current = edition(2, 20);
  const target = current.candidates[0];
  if (!target) throw Error("Missing target");
  target.recommended = true;
  expect(await study([baseline, null], [current, 1])).toMatchObject({
    updated: hit,
    fixed: hit,
    ties: 1,
    updatedShortlisted: 1,
    fixedShortlisted: 1,
  });
  const excluded = await study(
    [baseline, null],
    [{ ...current, stale: [1] }, 1],
    [{ ...edition(3, 40), dismissed: [2] }, 2],
  );
  expect(excluded).toMatchObject({
    coverage: { laterSnapshots: 2, unpublishableStart: 2, publishableStarts: 0 },
    updated: { count: 0 },
    fixed: { count: 0 },
    deltaMRR: null,
    deltaHitRate: null,
  });
});

it("counts a missed shortlist as a miss instead of dropping the comparison", async () => {
  const current = edition(2, 20, 7);
  current.candidates = Array.from({ length: 40 }, (_, i) => ({
    id: i + 1,
    tmdbId: 201 + i,
    genres: [],
    quality: 40 + i,
    popularity: 100,
    recommended: false,
    features: { ["Tag: " + (i === 0 ? "Quiet" : String(i))]: 1 },
  }));
  expect(await study([edition(1, 0), null], [current, 1])).toMatchObject({
    updated: hit,
    fixed: miss,
    updatedShortlisted: 1,
    fixedShortlisted: 0,
    wins: 1,
  });
});

it("uses one reference for multiple starts even when an intervening vote changes the next list", async () => {
  const baseline = edition(1, 0, 8);
  baseline.events = baseline.events.map((e) => ({ ...e, at: first - 365 * day }));
  baseline.context = { "Tag: Quiet": -6 };
  const firstStart = edition(2, 20, 7);
  const secondStart = edition(3, 40, 7);
  secondStart.candidates = secondStart.candidates.map((c) => ({
    ...c,
    id: c.id + 1000,
    tmdbId: c.tmdbId === null ? null : c.tmdbId + 1000,
  }));
  const result = await study([firstStart, 1], [secondStart, 1001], [baseline, null]);
  expect(result).toMatchObject({
    coverage: { publishableStarts: 2 },
    fixed: { count: 2, hits: 0, mrr: 0 },
    updated: { count: 2, hits: 1, mrr: 1 },
    wins: 2,
    ties: 0,
    losses: 0,
    deltaMRR: 1,
    deltaHitRate: 1,
  });
});

it("freezes the first published profile and skips cases already ranking at publication", async () => {
  const input = freeze([
    { ...edition(1, 0, 7), publishedAt: first + 3000 },
    { ...edition(2, 0, -7), cutoff: first + 100, publishedAt: first + 500 },
    edition(3, 20, 7),
  ]);
  const labels = sampleOutcomes(input);
  for (const row of labels.outcomes) {
    if (row.caseId !== 3) row.start = null;
    row.followedThrough += 3000;
    row.draws = [];
  }
  expect((await feedback(input, labels)).fixedProfile).toMatchObject({
    coverage: { baselineSnapshots: 1, laterSnapshots: 1, overlappingSnapshots: 1 },
    fixed: miss,
    updated: hit,
    wins: 1,
  });
});
