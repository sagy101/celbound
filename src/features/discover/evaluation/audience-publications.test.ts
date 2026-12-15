import { expect, it } from "vitest";
import { audience, audiencePreview } from "./audience";
import { freeze, publicationTime, windowMs, type Snapshot } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

function edition(caseId: number): Snapshot {
  const s = sample();
  return {
    ...s,
    caseId,
    events: [],
    candidates: s.candidates.slice(0, 7).map((c) => ({
      ...c,
      quality: 70,
      popularity: 1,
      anilistAt: s.cutoff,
      mal: { mean: 7, votes: 1000, at: s.cutoff },
    })),
  };
}

// One start, attributed to the last matching publication by the ordinary replay rule.
function score(first: Snapshot, last: Snapshot) {
  const frozen = freeze([first, last]);
  const labels = sampleOutcomes(frozen);
  const [a, b] = labels.outcomes;
  const target = last.candidates[1];
  if (!a || !b?.start || !target) throw Error("Missing fictional start");
  a.followedThrough = publicationTime(first) + windowMs;
  b.followedThrough = publicationTime(last) + windowMs;
  b.start.at = publicationTime(last) + 1;
  a.start = null;
  b.start.id = target.id;
  return audience(frozen, labels);
}

it.each([false, true])(
  "refuses a tied MAL loss or tie determined by file order (taste %s)",
  async (taste) => {
    const first = edition(1);
    const second = edition(2);
    if (taste) first.context = second.context = { "Tag: Quiet": 2 };
    const target = second.candidates[1];
    if (!target?.mal) throw Error("Missing rating");
    target.mal.mean = 3;
    for (const [a, b] of [
      [first, second],
      [second, first],
    ] as const) {
      await expect(score(a, b)).rejects.toThrow(/publication time/);
      await expect(audiencePreview(freeze([a, b]))).rejects.toThrow(/publication time/);
    }
  },
);

it.each(["votes", "missing MAL", "undated AniList", "stale", "profile", "alias order"])(
  "checks simultaneous evidence beyond the chosen title (%s)",
  async (change) => {
    const a = edition(1);
    const b = edition(2);
    const rival = b.candidates.at(-1);
    if (!rival?.mal) throw Error("Missing rival");
    if (change === "votes") rival.mal.votes = 999;
    if (change === "missing MAL") delete rival.mal;
    if (change === "undated AniList") delete rival.anilistAt;
    if (change === "stale") b.stale = [rival.id];
    if (change === "profile") b.context = { "Tag: Unrelated": 1 };
    // A new release ID changes the top six when contenders tie on every score.
    if (change === "alias order") b.candidates = b.candidates.map((c) => ({ ...c, id: 20 - c.id }));
    await expect(score(a, b)).rejects.toThrow(/publication time/);
  },
);

it("rejects a later remapping even if the start is for a different series", async () => {
  const a = edition(1);
  const b = edition(2);
  b.publishedAt = b.cutoff + 1;
  const rival = b.candidates.at(-1);
  if (!rival) throw Error("Missing rival");
  rival.tmdbId = 999;
  await expect(score(a, b)).rejects.toThrow(/identities/);
  await expect(audiencePreview(freeze([a, b]))).rejects.toThrow(/identities/);
});

it("keeps equivalent aliases, disjoint publications and later score updates", async () => {
  const a = edition(1);
  const b = edition(2);
  // Different observation times before the cutoff do not change the evidence.
  b.candidates = b.candidates.map((c) => ({
    ...c,
    id: c.id + 100,
    anilistAt: b.cutoff - 1,
    mal: { mean: 7, votes: 1000, at: b.cutoff - 1 },
  }));
  for (const arm of await score(a, b))
    expect(arm.paired).toMatchObject({ noStart: 1, scored: { count: 1, mrr: 1 } });
  const rival = b.candidates.at(-1);
  if (!rival) throw Error("Missing rival");
  delete rival.mal;
  b.publishedAt = b.cutoff + 1;
  expect(await score(a, b)).toHaveLength(5);
  delete b.publishedAt;
  b.candidates = b.candidates.map((c) => ({ ...c, tmdbId: c.id + 1000 }));
  expect(await score(a, b)).toHaveLength(5);
});

it("compares stale rivals only when both publications can claim the same start", async () => {
  const a = edition(1);
  const b = edition(2);
  const rival = b.candidates.at(-1);
  if (!rival) throw Error("Missing rival");
  a.stale = b.stale = [rival.id];
  delete rival.mal;
  await expect(score(a, b)).rejects.toThrow(/publication time/);
  a.stale = a.candidates.map((c) => c.id);
  for (const arm of await score(a, b))
    expect(arm.evidence).toMatchObject({ unpublishable: 1, partial: 1 });
});
