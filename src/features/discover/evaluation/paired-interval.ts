import { observationGroups } from "./observation-groups";
import {
  eligibleStart,
  pairedPointDelta,
  pointUnits,
  type PointDelta,
  type replay,
} from "./replay";
import { publicationTime, windowMs, type Frozen, type Snapshot } from "./snapshot";

type Cases = Awaited<ReturnType<typeof replay>>["cases"];

function blocks(
  input: Frozen,
  deltas: ReadonlyMap<number, number>,
  families?: ReadonlyMap<number, number>,
) {
  const rows = input.cases.map((s) => {
    const value = deltas.get(s.caseId);
    const start = publicationTime(s);
    const titles = new Set<string>();
    for (const item of s.candidates) {
      const family = families?.get(item.id);
      if (family !== undefined) titles.add("family/" + String(family));
      titles.add("catalog/" + String(item.id));
      if (item.tmdbId !== null) titles.add("series/" + String(item.tmdbId));
    }
    return {
      titles,
      observation: value === undefined ? null : { start, end: start + windowMs, value },
    };
  });
  return observationGroups(rows).map((values) => ({
    sum: values.reduce((sum, value) => sum + value, 0),
    count: values.length,
  }));
}

// Before observing starts, count the same groups with every eligible case
// contributing its window. Skipped editions still link related titles.
export function countPairedGroups(
  input: Frozen,
  eligible: Snapshot[],
  families: ReadonlyMap<number, number>,
) {
  return blocks(input, new Map(eligible.map((s) => [s.caseId, 0])), families).length;
}

// Fixed-seed cluster bootstrap. Weight starts equally even when blocks have different sizes.
export function uncertainty(input: Frozen, cases: Cases) {
  const deltas = new Map<number, PointDelta>();
  for (const c of cases)
    if (eligibleStart(c) && c.draws.length) deltas.set(c.caseId, pairedPointDelta(c));
  return pairedInterval(input, deltas);
}

export function pairedInterval(
  input: Frozen,
  deltas: ReadonlyMap<number, PointDelta>,
  families?: ReadonlyMap<number, number>,
) {
  const { scale, units } = pointUnits(deltas.values());
  const groups = blocks(
    input,
    new Map([...deltas].map(([id, delta]) => [id, units(delta)])),
    families,
  );
  const seed = 20261214;
  const count = groups.length;
  if (count < 2) return { groups: count, interval: null };
  let state = seed;
  const samples = Array.from({ length: 2000 }, () => {
    let sum = 0,
      starts = 0;
    for (let i = 0; i < count; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const selected = groups[Math.floor((state / 2 ** 32) * count)];
      if (!selected) throw Error("Missing resampled group");
      sum += selected.sum;
      starts += selected.count;
    }
    return sum / starts / scale;
  }).sort((a, b) => a - b);
  const percentile = (p: number) => samples[Math.ceil(p * samples.length) - 1];
  const low = percentile(0.025),
    high = percentile(0.975);
  if (low === undefined || high === undefined) throw Error("Missing bootstrap percentiles");
  return { groups: count, interval: { low, high, seed, resamples: samples.length } };
}
