import { expect, it } from "vitest";
import { audience, audiencePreview } from "./audience";
import { freeze, readFrozen, type Frozen, type Snapshot } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

// Independent editions. The second candidate leads on ties after reserving the first.
function edition(caseId: number): Snapshot {
  const s = sample();
  const cutoff = s.cutoff + caseId * 20 * 86400000;
  return {
    ...s,
    caseId,
    cutoff,
    events: [],
    candidates: s.candidates.slice(0, 7).map((c) => ({
      ...c,
      id: caseId * 20 + c.id,
      tmdbId: caseId * 20 + 1000 + c.id,
      popularity: 1,
      quality: 70,
      anilistAt: cutoff,
      mal: { mean: 7, votes: 1000, at: cutoff },
    })),
  };
}

function labels(frozen: Frozen) {
  const data = sampleOutcomes(frozen);
  for (const row of data.outcomes) {
    if (!row.start) throw Error("Missing synthetic start");
    row.start.id = row.caseId * 20 + 2;
    row.draws = [];
  }
  return data;
}

const empty = { count: 0, hits: null, topOne: null, mrr: null };

it("retains undated diagnostics without asserting any historical pair", async () => {
  const s = edition(1);
  for (const c of s.candidates) delete c.anilistAt;
  const frozen = freeze([s]);
  const saved = readFrozen(JSON.stringify(frozen));
  for (const arm of await audience(saved, labels(saved))) {
    expect(arm).toMatchObject({
      matchedStarts: { count: 1, mrr: 1 },
      evidence: { none: 1, partial: 0, complete: 0, unpublishable: 0 },
      paired: {
        scored: empty,
        vsAniList: null,
        uncertainty: { groups: 0, interval: null },
      },
    });
  }
});

it("keeps unsupported and missing competitor editions out of the same five paired arms", async () => {
  const complete = edition(1);
  const noMal = edition(2);
  const partial = edition(3);
  const stale = edition(4);
  const unrated = edition(5);
  const unproven = edition(6);
  const hidden = edition(7);
  for (const c of noMal.candidates) {
    delete c.mal;
    if (c.id !== 42) c.quality = 85;
  }
  for (const c of partial.candidates) if (c.id !== 62) delete c.mal;
  const contender = stale.candidates.at(-1);
  const zero = unrated.candidates.at(-1);
  const old = unproven.candidates.at(-1);
  if (!contender || !zero || !old) throw Error("Missing synthetic competitor");
  contender.quality = 99;
  delete contender.mal;
  stale.stale = [contender.id];
  zero.quality = 0;
  delete old.anilistAt;
  hidden.stale = hidden.candidates.map((c) => c.id);
  const frozen = freeze([complete, noMal, partial, stale, unrated, unproven, hidden]);
  const evidence = { complete: 1, none: 1, partial: 4, unpublishable: 1 };
  const preview = await audiencePreview(frozen);
  expect(preview.evidence).toEqual(evidence);
  const arms = await audience(frozen, labels(frozen));
  expect(arms).toHaveLength(5);
  for (const arm of arms) {
    expect(arm).toMatchObject({
      evidence,
      scored: { count: 6 },
      matchedStarts: { count: 5 },
      paired: {
        noStart: 0,
        retrievalMiss: 0,
        scored: { count: 1, mrr: 1 },
        vsAniList: { wins: 0, ties: 1, losses: 0, deltaMRR: 0 },
        uncertainty: { groups: 1, interval: null },
      },
    });
  }
  // A stale missing rival still shortens the baseline. Do not trim and re-rank the pools.
  expect(arms.find((a) => a.policy === "anilist")?.exposure.shown).toBe(35);
  expect(arms.find((a) => a.policy === "mal")?.exposure.shown).toBe(36);
});

it("separates a mature no-start from an unavailable target and ignores ineligible rivals", async () => {
  const s = edition(1);
  for (const c of s.candidates.slice(2)) delete c.mal;
  s.library = [1023, 1024];
  s.dismissed = [25];
  s.sequels = [26];
  const last = s.candidates.at(-1);
  if (!last) throw Error("Missing synthetic competitor");
  last.tmdbId = null;
  const frozen = freeze([s, edition(2)]);
  const data = labels(frozen);
  const [a, b] = data.outcomes;
  if (!a || !b?.start) throw Error("Missing labels");
  a.start = null;
  b.start.id = 999;
  for (const arm of await audience(frozen, data))
    expect(arm).toMatchObject({
      evidence: { complete: 2 },
      paired: { noStart: 1, retrievalMiss: 1, scored: empty, vsAniList: null },
    });
});

it("compares ranks on dated pairs only and counts misses as zero in each direction", async () => {
  const win = edition(1),
    loss = edition(2);
  const a = win.candidates[1],
    b = loss.candidates[1];
  if (!a || !b?.mal) throw Error("Missing target");
  a.quality = 40;
  b.mal.mean = 3;
  const frozen = freeze([win, loss, edition(3)]);
  const arms = await audience(frozen, labels(frozen));
  expect(arms.find((arm) => arm.policy === "mal")?.paired).toMatchObject({
    scored: { count: 3, hits: 2 / 3, mrr: 2 / 3 },
    vsAniList: { wins: 1, ties: 1, losses: 1, deltaMRR: 0 },
    uncertainty: { groups: 3, interval: { low: -1, high: 1 } },
  });
  expect(arms.find((arm) => arm.policy === "mal")?.pairedSegments).toMatchObject({
    higherMAL: { eligible: 1, shown: 1, entered: 1, left: 0, scored: { count: 1, hits: 1 } },
    higherAniList: { eligible: 1, shown: 0, entered: 0, left: 1, scored: { count: 1, hits: 0 } },
  });
  const single = freeze([win]);
  const results = await audience(single, labels(single));
  expect(results.find((arm) => arm.policy === "mal")?.paired.vsAniList).toEqual({
    wins: 1,
    ties: 0,
    losses: 0,
    deltaMRR: 1,
  });
});

it("rejects even one future AniList capture before ranking", () => {
  const s = edition(1);
  const rival = s.candidates.at(-1);
  if (!rival) throw Error("Missing rival");
  rival.anilistAt = s.cutoff + 1;
  expect(() => freeze([s])).toThrow(/Future audience score/);
});

it("reports an exact zero interval when grouped gains and losses in rank cancel", async () => {
  // Each independent pair has ranks 3,3 on AniList versus 2,6 on MAL.
  const cases = [1, 2, 3, 4].map((id) => {
    const s = edition(id);
    s.candidates = [90, 80, 70, 60, 50, 65, 40].map((quality, i) => {
      const c = s.candidates[i];
      if (!c?.mal) throw Error("Missing candidate");
      const mean = i === 5 ? (id % 2 ? 7.5 : 9.5) : quality / 10;
      return {
        ...c,
        features: {},
        genres: [],
        quality,
        tmdbId: i === 0 ? 10000 + Math.ceil(id / 2) : c.tmdbId,
        mal: { ...c.mal, mean },
      };
    });
    return s;
  });
  const frozen = freeze(cases);
  const outcomes = labels(frozen);
  for (const row of outcomes.outcomes) if (row.start) row.start.id = row.caseId * 20 + 6;
  const runs = await audience(frozen, outcomes);
  const raw = runs.find((r) => r.policy === "malRaw");
  expect(raw?.paired).toMatchObject({
    scored: { count: 4, mrr: 1 / 3 },
    vsAniList: { wins: 2, ties: 0, losses: 2, deltaMRR: 0 },
    uncertainty: { groups: 2, interval: { low: 0, high: 0 } },
  });
});

it("keeps an unrated title neutral in the blend alongside single-source and conflicting ratings", async () => {
  const s = edition(1);
  // The first title takes the wildcard. AniList alone (71) and adjusted MAL
  // alone (70.5) beat the neutral prior. The conflicting pair blends to 66.25.
  const scores = [
    [95, 10],
    [0, null],
    [71, null],
    [0, 7.1],
    [75, 8],
    [75, 8],
    [60, 10],
  ] as const;
  s.candidates = scores.map(([quality, mean], i) => {
    const c = s.candidates[i];
    if (!c) throw Error("Missing synthetic candidate");
    return {
      ...c,
      quality,
      anilistAt: quality ? s.cutoff : undefined,
      mal: mean ? { mean, votes: 1000, at: s.cutoff } : undefined,
    };
  });
  const frozen = freeze([s]);
  const arms = await audience(frozen, labels(frozen));
  expect(arms.find((arm) => arm.policy === "anilist")?.scored.mrr).toBe(1 / 5);
  expect(arms.find((arm) => arm.policy === "blend")).toMatchObject({
    matched: 5,
    belowPriorWeight: 0,
    bothRated: 4,
    evidence: { partial: 1 },
    scored: { count: 1, hits: 1, mrr: 1 / 5 },
    matchedStarts: empty,
    paired: { scored: empty, vsAniList: null },
    exposure: { shown: 6, withoutMal: 2, unrated: 1 },
  });
});

it.each([1, 999, 1000])(
  "tracks exposure below the MAL prior weight at sample size %i",
  async (votes) => {
    const s = edition(1);
    // Keep the wildcard fixed and all other means tied. Shrinkage alone can
    // remove the start from the six, even with dated ratings on every contender.
    s.candidates = s.candidates.map((c, i) => ({
      ...c,
      quality: i === 0 ? 95 : 82,
      mal: { mean: i === 0 ? 10 : 9.8, votes: i === 1 ? votes : 1000, at: s.cutoff },
    }));
    const frozen = freeze([s]);
    const below = votes < 1000;
    expect((await audiencePreview(frozen)).belowPriorWeight).toBe(Number(below));
    for (const arm of await audience(frozen, labels(frozen))) {
      const displaced = below && (arm.policy === "blend" || arm.policy === "mal");
      expect(arm).toMatchObject({
        evidence: { complete: 1 },
        belowPriorWeight: Number(below),
        paired: { scored: { count: 1, hits: displaced ? 0 : 1 } },
        exposure: { shown: 6, belowPriorWeight: Number(below && !displaced) },
      });
    }
  },
);

it("reports reach separately for less popular, lightly rated and disagreeing releases", async () => {
  const first = edition(1);
  const second = edition(2);
  const partial = edition(3);
  const other = edition(4);
  for (const s of [first, second, partial]) {
    const title = s.candidates[1];
    const rival = s.candidates.at(-1);
    if (!title?.mal || !rival?.mal) throw Error("Missing competitors");
    title.quality = 80;
    title.mal.mean = 7;
    title.mal.votes = 999;
    rival.quality = 70;
    rival.mal.mean = 8;
    rival.popularity = 0;
  }
  const incomplete = partial.candidates[0];
  const ignored = second.candidates.at(-1);
  if (!incomplete || !ignored) throw Error("Missing comparison control");
  delete incomplete.anilistAt;
  second.stale = [ignored.id];
  // A tied median in a second edition must not borrow the first edition's threshold.
  for (const c of other.candidates) c.popularity = 0;
  const frozen = freeze([first, second, partial, other]);
  const preview = await audiencePreview(frozen);
  const arms = await audience(frozen, labels(frozen));
  for (const arm of arms) {
    const reach = preview.pairedExposure.find((item) => item.policy === arm.policy);
    if (!reach) throw Error("Missing policy");
    expect(arm.pairedSegments).toMatchObject(reach.segments);
    expect(arm.pairedSegments).toMatchObject({
      lessPopular: { eligible: 1, scored: empty },
      lowSupport: { eligible: 2, scored: { count: 2 } },
      higherMAL: { eligible: 1, scored: empty },
      higherAniList: { eligible: 2, scored: { count: 2 } },
    });
  }
});

it.each([
  [8.02, 70.2, 1, 0],
  [8.06, 90.6, 0, 1],
  [8.01, 70.2, 0, 0],
  [8.07, 90.6, 0, 0],
] as const)(
  "classifies fractional ratings %s and %s at a full point",
  async (mean, quality, mal, anilist) => {
    const s = edition(1);
    const target = s.candidates[1];
    if (!target?.mal) throw Error("Missing comparison title");
    target.quality = quality;
    target.mal.mean = mean;
    const frozen = freeze([s]);
    for (const arm of await audience(frozen, labels(frozen))) {
      expect(arm.pairedSegments).toMatchObject({
        higherMAL: { eligible: mal, scored: { count: mal } },
        higherAniList: { eligible: anilist, scored: { count: anilist } },
      });
    }
  },
);

it("keeps small and large rating comparisons on dated cases even when an undated tie masks a gain", async () => {
  const small = edition(1),
    large = edition(2),
    undated = edition(3);
  small.candidates = small.candidates.slice(0, 3);
  undated.candidates = undated.candidates.slice(0, 3);
  for (const c of small.candidates) if (c.id === 22) c.quality = 40;
  for (const s of [large, undated]) {
    const target = s.candidates[1];
    if (!target?.mal) throw Error("Missing fictional score");
    target.mal.mean = 3;
  }
  for (const c of undated.candidates) delete c.anilistAt;
  const frozen = freeze([small, large, undated]);
  const rows = await audience(frozen, labels(frozen));
  for (const row of rows)
    expect(row).toMatchObject({
      pairedCohorts: {
        smallPool: { scored: { count: 1 } },
        largePool: { scored: { count: 1 } },
        cold: { scored: { count: 2 } },
        personalized: { scored: empty },
      },
    });
  expect(rows.find((r) => r.policy === "mal")).toMatchObject({
    cohorts: { smallPool: { count: 2, mrr: 0.75 } },
    pairedCohorts: {
      smallPool: { vsAniList: { deltaMRR: 0.5 } },
      largePool: { vsAniList: { deltaMRR: -1 } },
    },
  });
});

it("separates inactive observations from opposing votes or undated preferences", async () => {
  const cleared = edition(1),
    emptyEvent = edition(2),
    mixed = edition(3),
    context = edition(4);
  const vote = {
    key: "a",
    source: "vote" as const,
    weight: 7,
    at: sample().cutoff,
    features: { "Tag: Quiet": 1 },
  };
  cleared.events = [{ ...vote, weight: 0 }];
  emptyEvent.events = [{ ...vote, source: "add", features: { "Tag: Quiet": 0 } }];
  mixed.events = [vote, { ...vote, key: "b", weight: -7 }];
  context.context = { "Tag: Quiet": -2 };
  const frozen = freeze([cleared, emptyEvent, mixed, context]);
  for (const row of await audience(frozen, labels(frozen))) {
    expect(row.cohorts.cold.count).toBe(2);
    expect(row).toMatchObject({
      pairedCohorts: { cold: { scored: { count: 2 } }, personalized: { scored: { count: 2 } } },
    });
  }
});
