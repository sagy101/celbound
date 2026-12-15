import { expect, it } from "vitest";
import { trial } from "./trial";

const day = 86400000;
const asOf = 500 * day;
const seen = day;

function view(tmdbId: number, at = seen) {
  return {
    id: tmdbId,
    tmdbId,
    at,
    position: 1,
    foreground: true,
    lead: true,
    priorWatches: 0,
    kind: "action",
  };
}

function pair(index: number, local: number[], claude: number[], at = seen) {
  const edition = (assigned: string, ids: number[], issue: number) => ({
    issue,
    assigned,
    served: "local",
    fallback: assigned === "claude" ? "shorter" : null,
    publishedAt: at - 1,
    views: ids.map((id) => view(id, at)),
  });
  // The Claude assignment comes first and is served locally.
  return [edition("claude", claude, index * 2), edition("local", local, index * 2 + 1)];
}

function outcome(tmdbId: number, episodes: number, at = seen, followedThrough = asOf) {
  const episode = (n: number, days: number) => ({
    at: at + days * day,
    source: "manual",
    action: "episode",
    seasonNumber: 1,
    episodeNumber: n,
    priorWatches: n - 1,
    undone: false,
  });
  return {
    tmdbId,
    followedThrough,
    start: episodes ? episode(1, 14) : null,
    continuation: episodes === 2 ? episode(2, 30) : null,
    addedAt: null,
    dismissedAt: null,
    earlyDropAt: null,
  };
}

function run(pairs: object[], outcomes: object[]) {
  return trial({ version: 1, source: "synthetic", asOf, pairs, outcomes });
}

it("weights assigned edition pairs equally, keeping the pooled title rates separate", () => {
  const later = seen + 50 * day;
  const pairs = [pair(1, [1], [2, 3]), pair(2, [4, 5, 6], [7], later)];
  const outcomes = [
    outcome(1, 0),
    outcome(2, 2),
    outcome(3, 1),
    outcome(4, 1, later),
    outcome(5, 0, later),
    outcome(6, 0, later),
    outcome(7, 0, later),
  ];
  const result = run(pairs, outcomes);
  expect(result.assigned.startRateDifference).toBe(2 / 3 - 1 / 4);
  expect(result.assigned.paired.starts14).toMatchObject({
    matched: 2,
    excluded: 0,
    pending: 0,
    wins: 1,
    ties: 0,
    losses: 1,
    difference: 1 / 3,
    groups: 2,
    interval: { low: -1 / 3, high: 1, seed: 20261214, resamples: 2000 },
  });
  expect(result.assigned.paired.continuation30).toMatchObject({
    excluded: 2,
    matched: 0,
    pending: 0,
    difference: null,
    groups: 0,
    interval: null,
  });
  expect(result.excludingCrossovers).toEqual(result.assigned);
  expect(result).toEqual(run([...pairs].reverse(), [...outcomes].reverse()));
  expect(result.verdict).toBe("inconclusive");
});

it("requires every first exposure's complete window and never infers a missing outcome", () => {
  const pairs = [pair(1, [1, 2], [3])];
  const score = (...labels: object[]) =>
    run(pairs, [outcome(1, 2), outcome(3, 1), ...labels]).assigned.paired;
  expect(run(pairs, [outcome(1, 2), outcome(3, 1)]).assigned.allMature.continuation30).toEqual({
    difference: -1,
    pairedDirectionConflict: null,
    pooledDirectionConflict: null,
  });
  for (const metrics of [score(), score(outcome(2, 0, seen, seen + 14 * day - 1))]) {
    for (const metric of [metrics.starts14, metrics.continuation30]) {
      expect(metric).toMatchObject({
        matched: 0,
        pending: 1,
        excluded: 0,
        difference: null,
        interval: null,
      });
    }
  }
  const mature = score(outcome(2, 0, seen, seen + 14 * day));
  expect(mature.starts14).toMatchObject({
    matched: 1,
    difference: 0.5,
    wins: 1,
    groups: 1,
    interval: null,
  });
  expect(mature.continuation30).toMatchObject({
    matched: 1,
    difference: -1,
    losses: 1,
    interval: null,
  });
  const pending = score(outcome(2, 1, seen, seen + 30 * day - 1));
  expect(pending.starts14).toMatchObject({ matched: 1, difference: 0, ties: 1 });
  expect(pending.continuation30).toMatchObject({ matched: 0, pending: 1, difference: null });
  expect(score(outcome(2, 1, seen, seen + 30 * day)).continuation30).toMatchObject({
    matched: 1,
    difference: -0.5,
  });
});

it("keeps tied first receipts in frozen order and drops only the affected crossover pair", () => {
  const first = pair(1, [1], [1]);
  const later = seen + 40 * day;
  const second = pair(2, [2], [3], later);
  const result = run([first, second], [outcome(1, 1), outcome(2, 1, later), outcome(3, 2, later)]);
  expect(result.assigned.claude.titles).toBe(2);
  expect(result.assigned.paired.starts14).toMatchObject({ matched: 1, excluded: 1, ties: 1 });
  expect(result.excludingCrossovers.paired.continuation30).toMatchObject({
    matched: 1,
    excluded: 1,
    wins: 1,
  });
  const crossover = run([pair(1, [1, 2], [1])], [outcome(1, 1), outcome(2, 0)]);
  expect(crossover.assigned.paired.starts14).toMatchObject({ matched: 1, difference: 1 });
  expect(crossover.excludingCrossovers.paired.starts14).toMatchObject({
    matched: 0,
    excluded: 1,
    difference: null,
  });
});

it("keeps overlapping windows and repeated titles together without resetting attribution", () => {
  const middle = seen + 14 * day;
  const later = seen + 70 * day;
  const result = run(
    [pair(1, [1], [2]), pair(2, [3], [4], middle), pair(3, [1, 5], [6], later)],
    [
      outcome(1, 1),
      outcome(2, 2),
      outcome(3, 2, middle),
      outcome(4, 1, middle),
      outcome(5, 1, later),
      outcome(6, 2, later),
    ],
  );
  expect(result.assigned.paired.starts14).toMatchObject({
    matched: 3,
    groups: 2,
    ties: 3,
    interval: { low: 0, high: 0 },
  });
  expect(result.assigned.paired.continuation30).toMatchObject({
    matched: 3,
    groups: 1,
    difference: 1 / 3,
    interval: null,
  });
  expect(result.coverage.repeatedTitles).toBe(1);
});

it("classifies different fractions of equal value as ties", () => {
  const later = seen + 40 * day;
  const pairs = [pair(1, [1, 2, 3], [4, 5, 6, 7, 8, 9]), pair(2, [10], [11], later)];
  const result = run(pairs, [
    outcome(1, 2),
    outcome(2, 0),
    outcome(3, 0),
    outcome(4, 2),
    outcome(5, 2),
    outcome(6, 0),
    outcome(7, 0),
    outcome(8, 0),
    outcome(9, 0),
    outcome(10, 2, later),
    outcome(11, 1, later),
  ]);
  expect(result.assigned.paired.starts14).toMatchObject({ matched: 2, ties: 2, difference: 0 });
  expect(result.assigned.paired.continuation30).toMatchObject({
    matched: 2,
    ties: 1,
    losses: 1,
    difference: -0.5,
    groups: 2,
    interval: { low: -1, high: 0 },
  });
});

it("resamples whole groups with the number of pairs as the denominator", () => {
  const later = seen + 45 * day;
  const result = run(
    [pair(1, [1], [2]), pair(2, [3, 4, 5], [6]), pair(3, [7], [8, 9], later)],
    [
      outcome(1, 0),
      outcome(2, 1),
      outcome(3, 1),
      outcome(4, 0),
      outcome(5, 0),
      outcome(6, 0),
      outcome(7, 0, later),
      outcome(8, 1, later),
      outcome(9, 0, later),
    ],
  );
  // The overlapping pair differences of +1 and −1/3 stay together. The third pair is +1/2.
  expect(result.assigned.paired.starts14).toMatchObject({
    matched: 3,
    groups: 2,
    difference: 7 / 18,
    pooled: { interval: { low: 0.25, high: 0.5 } },
    interval: { low: 1 / 3, high: 1 / 2 },
  });
});

it("cancels exact opposite effects without floating-point wins", () => {
  const result = run(
    [pair(1, [1], [2, 3, 4]), pair(2, [5], [6, 7, 8])],
    [
      outcome(1, 0),
      outcome(2, 1),
      outcome(3, 0),
      outcome(4, 0),
      outcome(5, 1),
      outcome(6, 1),
      outcome(7, 1),
      outcome(8, 0),
    ],
  );
  expect(result.assigned.paired.starts14).toMatchObject({
    matched: 2,
    wins: 1,
    losses: 1,
    difference: 0,
    groups: 1,
    interval: null,
  });
});

it("keeps even twenty unanimous synthetic pairs inconclusive", () => {
  const cases = Array.from({ length: 20 }, (_, i) => {
    const at = seen + i * 20 * day;
    const local = i * 2 + 1;
    const claude = local + 1;
    return {
      pair: pair(i + 1, [local], [claude], at),
      outcomes: [outcome(local, 0, at), outcome(claude, 1, at)],
    };
  });
  const result = run(
    cases.map((c) => c.pair),
    cases.flatMap((c) => c.outcomes),
  );
  expect(result.assigned.paired.starts14).toMatchObject({
    matched: 20,
    groups: 20,
    wins: 20,
    difference: 1,
    interval: { low: 1, high: 1 },
  });
  expect(result).toMatchObject({ verdict: "inconclusive", apiCalls: 0, costUsd: 0 });
});

it("flags opposite results by title and by edition when the arms have different sizes", () => {
  const cases = Array.from({ length: 20 }, (_, i) => {
    const at = seen + i * 20 * day;
    const ids = Array.from({ length: 7 }, (_, k) => i * 7 + k + 1);
    const split = i % 2 === 0 ? 6 : 1;
    const local = ids.slice(0, split),
      claude = ids.slice(split);
    return {
      pair: pair(i + 1, local, claude, at),
      outcomes: ids.map((id, k) => outcome(id, k < split - 1 || k === split ? 1 : 0, at)),
    };
  });
  const result = run(
    cases.map((c) => c.pair),
    cases.flatMap((c) => c.outcomes),
  );
  const starts = result.assigned.paired.starts14;
  expect(starts).toMatchObject({
    wins: 20,
    difference: 1 / 6,
    groups: 20,
    pooled: {
      local: { hits: 50, eligible: 70 },
      claude: { hits: 20, eligible: 70 },
      directionConflict: true,
    },
  });
  expect(result.assigned.allMature.starts14).toMatchObject({
    pairedDirectionConflict: true,
    pooledDirectionConflict: false,
  });
  expect(starts.pooled.difference).toBeCloseTo(-3 / 7);
  expect(starts.pooled.interval?.high).toBeLessThan(0);
  expect(starts.pooled.interval?.low).toBeCloseTo(-3 / 7);
  expect(result.verdict).toBe("inconclusive");
});

it("pools only complete pairs and keeps no-data, ties and single groups distinct", () => {
  const result = run(
    [pair(1, [1, 2], [3]), pair(2, [4], [5])],
    [outcome(1, 0), outcome(2, 0), outcome(3, 0), outcome(5, 2)],
  );
  expect(result.assigned.startRateDifference).toBe(0.5);
  expect(result.assigned.allMature).toEqual({
    starts14: { difference: 0.5, pairedDirectionConflict: false, pooledDirectionConflict: false },
    continuation30: {
      difference: null,
      pairedDirectionConflict: null,
      pooledDirectionConflict: null,
    },
  });
  expect(result.assigned.paired.starts14.pooled).toEqual({
    local: { hits: 0, eligible: 2 },
    claude: { hits: 0, eligible: 1 },
    difference: 0,
    directionConflict: false,
    interval: null,
  });
  expect(result.assigned.paired.continuation30.pooled).toMatchObject({
    difference: null,
    directionConflict: null,
    interval: null,
  });
});

it.each(["repeat", "pending", "not started"])(
  "keeps related pairs in one group through a %s pair without counting its missing observations",
  (mode) => {
    const later = seen + 45 * day;
    const bridge = seen + 90 * day;
    const repeats = mode === "repeat";
    const pending = mode === "pending";
    const pairs = [
      pair(1, [1, 2], [3]),
      pair(2, [4, 5], [6], later),
      pair(3, repeats ? [1, 4] : [1, 4, 7], repeats ? [] : [8], bridge),
    ];
    const outcomes = [
      outcome(1, 0),
      outcome(2, 1),
      outcome(3, 2),
      outcome(4, 0, later),
      outcome(5, 1, later),
      outcome(6, 2, later),
    ];
    if (!repeats) {
      outcomes.push(
        outcome(7, 0, bridge, pending ? bridge + 14 * day - 1 : asOf),
        outcome(8, 0, bridge),
      );
    }
    const result = run(pairs, outcomes);
    const complete = !pending && !repeats;
    expect(result.assigned.paired).toMatchObject({
      starts14: {
        matched: complete ? 3 : 2,
        excluded: Number(repeats),
        pending: Number(pending),
        groups: 1,
        interval: null,
        wins: 2,
        ties: Number(complete),
        losses: 0,
        difference: complete ? 1 / 3 : 1 / 2,
        pooled: {
          local: { hits: 2, eligible: complete ? 5 : 4 },
          claude: { hits: 2, eligible: complete ? 3 : 2 },
          interval: null,
        },
      },
      continuation30: {
        matched: 2,
        excluded: Number(!pending),
        pending: Number(pending),
        groups: 1,
        interval: null,
        wins: 2,
        difference: 1,
        pooled: {
          local: { hits: 0, eligible: 2 },
          claude: { hits: 2, eligible: 2 },
          interval: null,
        },
      },
    });
    expect(result.excludingCrossovers).toEqual(result.assigned);
  },
);

it("removes crossover links only for crossover sensitivity", () => {
  const later = seen + 45 * day;
  const pairs = [
    pair(1, [1, 2], [3]),
    pair(2, [4, 5], [6], later),
    pair(3, [], [1, 4], seen + 90 * day),
  ];
  const result = run(pairs, [
    outcome(1, 0),
    outcome(2, 1),
    outcome(3, 2),
    outcome(4, 0, later),
    outcome(5, 1, later),
    outcome(6, 2, later),
  ]);
  expect(result.assigned.paired.starts14).toMatchObject({ matched: 2, groups: 1, interval: null });
  expect(result.excludingCrossovers.paired.starts14).toMatchObject({
    matched: 2,
    groups: 2,
    difference: 0,
  });
});

it("checks both windows against all mature titles even when a pair is pending or one-sided", () => {
  const first = pair(1, [1], [2, 3, 4, 5]);
  const local = [6, 7, 8, 9, 10, 11];
  const labels = [1, 2, 1, 0, 0, 2, 2, 0, 0, 0, 0, 1].map((episodes, i) =>
    outcome(i + 1, episodes),
  );
  const pending = run([first, pair(2, local, [12, 13])], labels);
  const crossover = run([first, pair(2, local, [12]), pair(3, [12], [], seen + 40 * day)], labels);

  expect(pending.assigned.claude.starts14).toMatchObject({ pending: 1, eligible: 5 });
  expect(pending.assigned).toEqual(pending.excludingCrossovers);
  const agree = { pairedDirectionConflict: false, pooledDirectionConflict: false };
  const conflict = { pairedDirectionConflict: true, pooledDirectionConflict: true };
  expect(crossover.assigned.allMature).toEqual({
    starts14: { difference: 3 / 5 - 3 / 7, ...agree },
    continuation30: { difference: 1 / 3 - 2 / 3, ...agree },
  });
  for (const [group, counts] of [
    [pending.assigned, { pending: 1, excluded: 0 }],
    [crossover.excludingCrossovers, { pending: 0, excluded: 2 }],
  ] as const) {
    const matched = { ...counts, matched: 1, pooled: { directionConflict: false } };
    expect(group.paired.starts14).toMatchObject({ ...matched, difference: -0.5 });
    expect(group.paired.continuation30).toMatchObject({ ...matched, difference: 0.5 });
  }
  expect(pending.assigned.allMature).toEqual({
    starts14: { difference: 3 / 5 - 3 / 7, ...conflict },
    continuation30: { difference: 1 / 3 - 2 / 3, ...conflict },
  });
  expect(crossover.excludingCrossovers.allMature).toEqual({
    starts14: { difference: 1 / 2 - 3 / 7, ...conflict },
    continuation30: { difference: 1 / 2 - 2 / 3, ...conflict },
  });
  expect(pending.verdict).toBe("inconclusive");
  expect(crossover.verdict).toBe("inconclusive");
});
