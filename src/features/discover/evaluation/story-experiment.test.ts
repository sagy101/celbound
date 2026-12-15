import { expect, it } from "vitest";
import { familySensitivity, storyExperiment } from "./story-experiment";
import { storyPatterns, type History } from "./story-patterns";

const liked = (family: number): History => ({
  family,
  patterns: ["deliberate pace"],
  signal: "liked",
});

it("groups related seasons and rewatches, excludes unknowns and preserves disagreement", () => {
  const sparse = [liked(1), liked(1), liked(1), liked(2), { ...liked(3), signal: null }];
  expect(storyPatterns(sparse)).toEqual([]);
  const supported = [...sparse, liked(3)];
  expect(storyPatterns(supported)).toEqual([{ pattern: "deliberate pace", direction: "positive" }]);
  expect(storyPatterns([...supported, { ...liked(1), signal: "disliked" }])).toEqual([
    { pattern: "deliberate pace", direction: "mixed" },
  ]);
  expect(storyPatterns(supported.slice(1).reverse())).toEqual(storyPatterns(supported));
});

it("keeps at most four supported patterns across the five story dimensions", () => {
  const history: History[] = [1, 2, 3].map((family) => ({
    family,
    signal: "disliked",
    patterns: ["episodic", "deliberate pace", "investigation", "ensemble", "hopeful tone"],
  }));
  const result = storyPatterns(history);
  expect(result).toHaveLength(4);
  expect(result.every((item) => item.direction === "negative")).toBe(true);
  expect(storyPatterns([...history].reverse())).toEqual(result);
});

it("separates visible differences from supported contrasts in the four matched cells", () => {
  const study = storyExperiment();
  expect(study).toMatchObject({
    source: "synthetic",
    apiCalls: 0,
    costUsd: 0,
    pairs: 10,
    coldStarts: 1,
    sparse: 1,
    premises: { available: 16, missing: 3, rejected: 1 },
  });
  expect(
    study.cells.map(({ pastPatterns, candidatePremises }) => [pastPatterns, candidatePremises]),
  ).toEqual([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]);
  for (const cell of study.cells) {
    // A missing setup or a paraphrase can make the strings different without revealing a contrast.
    const different = cell.candidatePremises ? 9 : 0;
    expect(cell).toMatchObject({
      withPatterns: cell.pastPatterns ? 8 : 0,
      withMixedPatterns: cell.pastPatterns ? 1 : 0,
      withPremises: cell.candidatePremises ? 16 : 0,
      differentCandidates: different,
      contrastingPairs: cell.candidatePremises ? 6 : 0,
      supportedContrasts: cell.pastPatterns && cell.candidatePremises ? 2 : 0,
      changedByPremiseSwap: different,
      changedBySlotShuffle: different,
    });
  }
});

it("checks each supporting family once per pair, distinguishing lost and newly supported contrasts", () => {
  // Either pace can still support the first contrast. The ensemble contrast loses
  // all support. Removing a lone dissenting family resolves the mixed pace case.
  expect(storyExperiment().familySensitivity).toMatchObject({
    pairsTested: 8,
    removals: 40,
    lostAnyPattern: 36,
    lostAllPatterns: 6,
    resolvedMixedPattern: 1,
    supportedBefore: 9,
    lostContrastSupport: 3,
    gainedContrastSupport: 1,
  });
});

it("removes all rewatches together and ignores unknown or unrelated sparse signals", () => {
  const left = { pattern: "deliberate pace", text: "A year passes." } as const;
  const right = { pattern: "urgent pace", text: "An hour remains." } as const;
  const history: History[] = [
    liked(1),
    liked(1),
    liked(2),
    liked(3),
    { ...liked(4), signal: null },
    { ...liked(5), patterns: ["solo"] },
  ];
  const compare = (rows: History[]) => familySensitivity([{ history: rows, left, right }]);
  expect(compare(history)).toMatchObject({
    pairsTested: 1,
    removals: 3,
    lostAnyPattern: 3,
    lostAllPatterns: 3,
    supportedBefore: 3,
    lostContrastSupport: 3,
  });
  const stronger = [...history, liked(4)];
  expect(compare(stronger)).toMatchObject({
    removals: 4,
    lostAnyPattern: 0,
    supportedBefore: 4,
    lostContrastSupport: 0,
  });
  expect(compare([...stronger].reverse())).toEqual(compare(stronger));
});

it("fingerprints actual inputs deterministically without emitting histories, prose or rankings", () => {
  const report = storyExperiment();
  const output = JSON.stringify(report);
  expect(JSON.stringify(storyExperiment())).toBe(output);
  expect(new Set(report.cells.map((cell) => cell.fingerprint)).size).toBe(4);
  for (const cell of report.cells) expect(cell.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(output).not.toMatch(
    /"slot"|"order"|"family"|"traits"|"premise"|deliberate pace|ensemble/i,
  );
});
