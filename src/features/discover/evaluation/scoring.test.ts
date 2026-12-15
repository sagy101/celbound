import { expect, it } from "vitest";
import { audience } from "./audience";
import { replay } from "./replay";
import { freeze, pair } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

it("requires the latest publishable edition even across aliases and unordered cases", () => {
  const s = sample();
  const newer = {
    ...s,
    caseId: 2,
    cutoff: s.cutoff + 1000,
    candidates: s.candidates.map((c) => (c.id === 1 ? { ...c, id: 51 } : c)),
  };
  const make = (stale: number[], assignRecent = false) => {
    const input = freeze([{ ...newer, stale }, s]);
    const labels = sampleOutcomes(input);
    const [recent, earlier] = labels.outcomes;
    if (!recent || !earlier?.start) throw Error("missing cases");
    earlier.start.at = newer.cutoff + 1;
    recent.start = assignRecent ? { ...earlier.start, id: 51 } : null;
    if (assignRecent) earlier.start = null;
    return () => pair(input, labels);
  };
  expect(make([])).toThrow(/latest eligible/);
  expect(make([], true)).not.toThrow();
  expect(make([51], true)).toThrow(/latest eligible/);
  expect(make([51])).not.toThrow();
});

it("rejects manual labels without evidence of an individual, surviving first regular start", () => {
  const input = freeze([sample()]);
  const labels = sampleOutcomes(input);
  const row = labels.outcomes[0];
  if (!row?.start) throw Error("missing start");
  const { id, at, source } = row.start;
  const check = (start: object) => pair(input, { ...labels, outcomes: [{ ...row, start }] });
  expect(() => check({ id, at, source })).toThrow();
  for (const invalid of [
    { action: "season" },
    { seasonNumber: 0 },
    { episodeNumber: 0 },
    { undone: true },
    { priorWatches: 1 },
    { source: "import" },
  ])
    expect(() => check({ ...row.start, ...invalid })).toThrow();
});

it("ranks the popularity leader first even if the constrained selector reserves it", async () => {
  const input = freeze([sample()]);
  const labels = sampleOutcomes(input);
  const start = labels.outcomes[0]?.start;
  if (!start) throw Error("missing start");
  start.id = 12;
  const report = await replay(input, labels);
  expect(report.cases[0]).toMatchObject({ popularity: 1, control: 6 });
});

it.each(["library", "dismissed", "sequels", "stale", "unmapped"])(
  "ignores MAL scores on %s titles",
  async (kind) => {
    const s = sample();
    const title = s.candidates[0];
    if (!title) throw Error("missing title");
    title.mal = { mean: 9, votes: 200, at: s.cutoff };
    switch (kind) {
      case "library":
        s.library.push(201);
        break;
      case "dismissed":
        s.dismissed.push(1);
        break;
      case "sequels":
        s.sequels.push(1);
        break;
      case "stale":
        s.stale.push(1);
        break;
      case "unmapped":
        title.tmdbId = null;
        break;
    }
    const input = freeze([s]);
    await expect(audience(input, sampleOutcomes(input))).rejects.toThrow(/No MAL/);
  },
);

it("reports paired outcomes, original rating coverage and displayed unrated titles by cohort", async () => {
  const s = sample();
  s.candidates = s.candidates.slice(0, 4);
  const [first, second, third, fourth] = s.candidates;
  if (!first || !second || !third || !fourth) throw Error("missing titles");
  first.mal = second.mal = fourth.mal = { mean: 8, votes: 400, at: s.cutoff };
  second.quality = third.quality = 0;
  s.stale = [4];
  const input = freeze([s]);
  const labels = sampleOutcomes(input);
  const report = await audience(input, labels);
  for (const arm of report)
    expect(arm).toMatchObject({
      eligible: 3,
      matched: 2,
      bothRated: 1,
      matchedStarts: { count: 1, hits: 1 },
      exposure: { shown: 3, withoutMal: 1, unrated: 1 },
      cohorts: { cold: { count: 0 }, personalized: { count: 1 }, smallPool: { count: 1 } },
    });
  const target = labels.outcomes[0]?.start;
  if (!target) throw Error("missing start");
  target.id = 2;
  const malOnly = await audience(input, labels);
  for (const arm of malOnly)
    expect(arm).toMatchObject({ scored: { count: 1 }, matchedStarts: { count: 0, mrr: null } });
});
it("attributes a tied cutoff only to its last publishable case in the frozen order", () => {
  const first = sample();
  for (const stale of [[1], []]) {
    const frozen = freeze([
      { ...first, stale },
      { ...first, caseId: 2 },
    ]);
    const labels = sampleOutcomes(frozen);
    const a = labels.outcomes[0],
      b = labels.outcomes[1];
    if (!a || !b) throw Error("Missing synthetic cases");
    b.start = null;
    expect(() => pair(frozen, labels)).toThrow(/latest eligible/);
    b.start = a.start;
    a.start = null;
    expect(pair(frozen, labels)).toHaveLength(2);
  }
});

it("credits starts only after publication even if an older request finishes later", () => {
  const s = sample();
  const first = { ...s, publishedAt: s.cutoff + 3000 };
  const later = { ...s, caseId: 2, cutoff: s.cutoff + 500, publishedAt: s.cutoff + 1000 };
  const input = freeze([first, later]);
  const at = (offset: number, index: number) => {
    const labels = sampleOutcomes(input);
    for (const [i, row] of labels.outcomes.entries()) {
      row.followedThrough += 3000;
      if (i !== index) row.start = null;
      else if (row.start) row.start.at = s.cutoff + offset;
    }
    return () => pair(input, labels);
  };
  expect(at(1000, 1)).toThrow(/Invalid or repeated/);
  expect(at(1001, 1)).not.toThrow();
  expect(at(3001, 1)).toThrow(/latest eligible/);
  expect(at(3001, 0)).not.toThrow();
  expect(at(14 * 86400000 + 3000, 0)).not.toThrow();
  expect(at(14 * 86400000 + 3001, 0)).toThrow(/Invalid or repeated/);
  const incomplete = sampleOutcomes(input);
  expect(() => pair(input, incomplete)).toThrow(/Incomplete/);
  expect(() => freeze([{ ...first, publishedAt: s.cutoff - 1 }])).toThrow(/publication/i);
});
