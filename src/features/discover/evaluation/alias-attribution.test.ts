import { expect, it } from "vitest";
import { freeze, pair } from "./snapshot";
import { sample, sampleOutcomes } from "./synthetic";

const day = 86400000;
const base = sample();
const eligible = { ...base, caseId: 2, cutoff: base.cutoff + 15 * day };
const start = eligible.cutoff + 3000;
function alias(caseId: number, cutoff: number, tmdbId: number | null) {
  return {
    ...base,
    caseId,
    cutoff,
    candidates: base.candidates.map((c) => (c.id === 1 ? { ...c, id: 51, tmdbId } : c)),
  };
}
const historical = alias(1, base.cutoff, 201);
const unmapped = alias(3, eligible.cutoff + 1000, null);

function attribution(cases: (typeof base)[], credit: number[]) {
  const frozen = freeze(cases);
  const labels = sampleOutcomes(frozen);
  for (const row of labels.outcomes) {
    row.followedThrough = start + 15 * day;
    if (!row.start) throw Error("Missing test start");
    row.start = credit.includes(row.caseId)
      ? {
          ...row.start,
          id: row.caseId === eligible.caseId ? 1 : 51,
          at: start,
        }
      : null;
  }
  return () => pair(frozen, labels);
}

it("preserves credit when a historical alias loses its mapping outside the first edition's window", () => {
  const cases = [unmapped, historical, eligible];
  expect(attribution(cases, [2])).not.toThrow();
  expect(attribution(cases, [3])).toThrow(/latest eligible/);
  expect(attribution(cases, [2, 3])).toThrow(/latest eligible/);
});

it("cannot turn an unmapped alias into a miss in the same edition as the eligible title", () => {
  const current = {
    ...unmapped,
    candidates: [...unmapped.candidates, ...eligible.candidates.slice(0, 1)],
  };
  expect(attribution([historical, current], [3])).toThrow(/latest eligible/);
});

it("rejects conflicting prior identities but never learns from a future publication", () => {
  const changed = alias(4, base.cutoff + day, 900);
  expect(attribution([historical, changed, unmapped], [3])).toThrow(/conflicting/i);
  expect(
    attribution([historical, { ...changed, publishedAt: start }, unmapped], [3]),
  ).not.toThrow();
  expect(
    attribution([eligible, unmapped, { ...historical, publishedAt: start + 1 }], [3]),
  ).not.toThrow();
  expect(attribution([eligible, unmapped], [3])).not.toThrow();
});

it("counts the same series only once when both starts have disjoint follow-up windows", () => {
  const late = { ...unmapped, cutoff: eligible.cutoff + 15 * day };
  const frozen = freeze([historical, eligible, late]);
  const labels = sampleOutcomes(frozen);
  const [first, , last] = labels.outcomes;
  if (!first || !last?.start) throw Error("Missing test start");
  first.start = null;
  last.start.id = 51;
  expect(() => pair(frozen, labels)).toThrow(/canonical/);
});
