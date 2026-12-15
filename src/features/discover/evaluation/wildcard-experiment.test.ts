import { expect, it } from "vitest";
import { wildcardExperiment } from "./wildcard-experiment";

it("negative feedback does not displace a neutral wildcard with the conflicting title", async () => {
  const report = await wildcardExperiment();
  for (const mode of ["local", "scriptedLast", "fallback"]) {
    const matched = report.cells.find((cell) => cell.mode === mode && cell.quality === 80);
    expect(matched).toMatchObject({
      pairs: 2,
      affinityDecreased: 2,
      shownBefore: 1,
      shownAfter: 0,
      wildcardAfter: 0,
      enteredAsWildcard: 0,
      displacedAlternative: 0,
      leftSix: 1,
    });
  }
});

it("checks the quality boundary, an unrelated vote and a cleared vote on the same slate", async () => {
  const report = await wildcardExperiment();
  const outside = report.cells.filter((cell) => cell.quality === 79);
  expect(outside).toHaveLength(3);
  for (const cell of outside) {
    expect(cell).toMatchObject({
      pairs: 2,
      affinityDecreased: 2,
      shownBefore: 0,
      shownAfter: 0,
      wildcardAfter: 0,
      enteredAsWildcard: 0,
      displacedAlternative: 0,
    });
  }
  for (const cell of report.cells) {
    expect(cell.unrelatedChanged).toBe(0);
    expect(cell.clearedChanged).toBe(0);
    expect(cell.sixWithOneWildcard).toBe(2);
  }
});

it("uses a real final selector, verifies the requested policy, and keeps the output anonymous", async () => {
  const report = await wildcardExperiment();
  expect(report).toMatchObject({
    source: "synthetic",
    apiCalls: 0,
    costUsd: 0,
    fallbackDifferences: 0,
    scriptedLastPairs: 4,
  });
  expect(report.cells).toHaveLength(6);
  const printed = JSON.stringify(report);
  expect(printed).toBe(JSON.stringify(await wildcardExperiment()));
  expect(printed).not.toMatch(/Tag: |Genre: |tmdbId|caseId|features|preferences|messages|order"/);
});
