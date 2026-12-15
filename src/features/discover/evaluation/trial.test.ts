import { expect, it } from "vitest";
import { trial } from "./trial";

const day = 86400000;
const seen = 50 * day;
const asOf = seen + 40 * day;
const episode = (n: number, days: number) => ({
  source: "manual",
  action: "episode",
  seasonNumber: 1,
  episodeNumber: n,
  priorWatches: n - 1,
  undone: false,
  at: seen + days * day,
});
function view(tmdbId: number, position = 1) {
  return {
    id: tmdbId + 100,
    tmdbId,
    position,
    lead: position === 1,
    at: seen,
    foreground: true,
    priorWatches: 0,
    kind: "dwell",
    visibleFraction: 0.5,
    continuousMs: 1000,
  };
}
function label(tmdbId: number) {
  return {
    tmdbId,
    followedThrough: asOf,
    start: null,
    continuation: null,
    addedAt: null,
    dismissedAt: null,
    earlyDropAt: null,
  };
}
function sample() {
  const local = {
    issue: 1,
    publishedAt: seen - day,
    assigned: "local",
    served: "local",
    fallback: null,
    views: [view(111111), view(111111), view(222222, 2)],
  };
  const other = {
    issue: 2,
    publishedAt: seen - 1000,
    assigned: "claude",
    served: "local",
    fallback: "unavailable",
    views: [{ ...view(111111), id: 777777, at: seen + day }, view(333333, 2)],
  };
  const outcomes = [
    { ...label(111111), start: episode(1, 14), continuation: episode(2, 30), addedAt: seen + 1 },
    { ...label(222222), dismissedAt: seen + day },
    { ...label(333333), start: episode(1, 1), earlyDropAt: seen + 3 * day },
  ];
  return { version: 1, source: "synthetic", asOf, pairs: [[local, other]], outcomes };
}

it("counts the first qualified canonical exposure once and credits the assigned fallback arm", () => {
  const report = trial(sample());
  expect(report).toMatchObject({
    verdict: "inconclusive",
    apiCalls: 0,
    costUsd: 0,
    coverage: { titles: 3, uniqueViews: 4, repeatedTitles: 1, crossovers: 1 },
    assigned: {
      local: {
        titles: 2,
        starts14: { eligible: 2, hits: 1, rate: 0.5, pending: 0 },
        continuation30: { eligible: 1, hits: 1, rate: 1 },
        adds14: 1,
        dismissals14: 1,
        positions: [1, 1, 0, 0, 0, 0],
      },
      claude: {
        titles: 1,
        fallbacks: 1,
        starts14: { eligible: 1, hits: 1, rate: 1 },
        continuation30: { eligible: 1, hits: 0, rate: 0 },
        earlyDrops14: 1,
      },
      startRateDifference: 0.5,
    },
    excludingCrossovers: {
      local: {
        titles: 1,
        starts14: { eligible: 1, hits: 0 },
        continuation30: { eligible: 0, rate: null },
      },
      startRateDifference: 1,
    },
  });
  expect(JSON.stringify(report)).not.toMatch(
    /111111|222222|333333|777777|tmdbId|episodeNumber|publishedAt/,
  );
  expect(trial(sample())).toEqual(report);
});

it("requires completed 14 and 30 day windows independently even with early positive outcomes", () => {
  const s = sample();
  const a = { ...label(111111), start: episode(1, 1), continuation: episode(2, 2) };
  const run = (followedThrough: number) => trial({ ...s, outcomes: [{ ...a, followedThrough }] });
  const early = run(seen + 14 * day - 1);
  expect(early.assigned.local.starts14).toEqual({ eligible: 0, hits: 0, rate: null, pending: 2 });
  expect(early.assigned.startRateDifference).toBeNull();
  expect(early.assigned.claude.starts14.pending).toBe(1);
  const middle = run(seen + 30 * day - 1);
  expect(middle.assigned.local.starts14).toEqual({ eligible: 1, hits: 1, rate: 1, pending: 1 });
  expect(middle.assigned.local.continuation30).toEqual({
    eligible: 0,
    hits: 0,
    rate: null,
    pending: 1,
  });
  expect(run(seen + 30 * day).assigned.local.continuation30.hits).toBe(1);
});

it("keeps out-of-window starts and second episodes out of the numerator", () => {
  const first = { ...label(111111), start: episode(1, 14), continuation: episode(2, 31) };
  const second = { ...label(222222), start: { ...episode(1, 14), at: seen + 14 * day + 1 } };
  const report = trial({ ...sample(), outcomes: [first, second] });
  expect(report.assigned.local.starts14).toMatchObject({ eligible: 2, hits: 1 });
  expect(report.assigned.local.continuation30).toMatchObject({ eligible: 1, hits: 0 });
});

function pairWith(views: object[]) {
  const [local, other] = sample().pairs[0] ?? [];
  return {
    ...sample(),
    pairs: [
      [
        { ...local, views },
        { ...other, views: [] },
      ],
    ],
    outcomes: [],
  };
}

it("ignores hidden and short views, accepts a deliberate action and chooses by receipt time", () => {
  const card = view(111111);
  const action = {
    id: card.id,
    tmdbId: card.tmdbId,
    at: seen,
    position: 1,
    lead: true,
    foreground: true,
    priorWatches: 0,
    kind: "action",
  };
  const s = pairWith([
    { ...card, continuousMs: 999 },
    { ...view(222222), visibleFraction: 0.49 },
    { ...view(333333), foreground: false },
    { ...action, foreground: false },
    action,
  ]);
  expect(trial(s).coverage).toMatchObject({ titles: 1, uniqueViews: 1, unqualified: 4 });
  const [a, b] = sample().pairs[0] ?? [];
  const changed = { ...s, pairs: [[{ ...a, views: [{ ...card, at: seen + 2 * day }] }, b]] };
  const report = trial(changed);
  expect(report.assigned.claude.titles).toBe(2);
  expect(report.assigned.local.titles).toBe(0);
  expect(report.coverage.crossovers).toBe(1);
});

it.each([
  { source: "import" },
  { action: "season" },
  { seasonNumber: 0 },
  { episodeNumber: 0 },
  { priorWatches: 1 },
  { undone: true },
  { at: seen },
  { at: asOf + 1 },
])("rejects invalid first marks %j", (change) => {
  const outcome = { ...label(111111), start: { ...episode(1, 1), ...change } };
  expect(() => trial({ ...sample(), outcomes: [outcome] })).toThrow();
});

it.each([
  { ...label(111111), start: episode(1, 1), continuation: episode(1, 2) },
  { ...label(111111), start: episode(1, 1), continuation: { ...episode(2, 2), episodeNumber: 1 } },
  { ...label(111111), start: episode(1, 3), continuation: episode(2, 2) },
  { ...label(111111), continuation: episode(2, 2) },
  { ...label(111111), start: episode(1, 3), followedThrough: seen + day },
  { ...label(111111), start: episode(1, 1), continuation: episode(2, 41) },
  { ...label(111111), followedThrough: asOf + 1 },
  { ...label(111111), addedAt: asOf + 1 },
  label(999999),
])("rejects contradictory follow-up or unexposed labels %#", (outcome) => {
  expect(() => trial({ ...sample(), outcomes: [outcome] })).toThrow();
});

it("rejects ambiguous labels, mappings and assignments", () => {
  const s = sample();
  const [a, b] = s.pairs[0] ?? [];
  expect(() => trial({ ...s, outcomes: [label(111111), label(111111)] })).toThrow();
  expect(() =>
    trial({ ...s, pairs: [[a, { ...b, assigned: "local", fallback: null }]] }),
  ).toThrow();
  expect(() => trial({ ...s, pairs: [[a, { ...b, issue: 1 }]] })).toThrow();
  expect(() => trial({ ...s, pairs: [[a, { ...b, fallback: null }]] })).toThrow();
  expect(() => trial({ ...s, pairs: [[a, { ...b, served: "claude" }]] })).toThrow();
  expect(() => trial(pairWith([view(1), { ...view(1), tmdbId: 2 }]))).toThrow();
  expect(() => trial(pairWith([{ ...view(1), at: asOf + 1 }]))).toThrow();
  expect(() => trial(pairWith([{ ...view(1), at: seen - 2 * day }]))).toThrow();
  expect(() => trial({ ...s, title: "private" })).toThrow();
});

it("rejects more than six canonical picks and previously watched titles at publication", () => {
  expect(() => trial(pairWith(Array.from({ length: 7 }, (_, i) => view(i + 1))))).toThrow();
  expect(() => trial(pairWith([{ ...view(3), priorWatches: 1 }]))).toThrow();
});

it("collapses aliases and same-arm repeats without reassigning or resetting their clock", () => {
  const first = pairWith([view(111111), { ...view(111111), id: 888888, at: seen + 1 }]);
  const [a, b] = first.pairs[0] ?? [];
  const later = {
    ...a,
    issue: 3,
    publishedAt: seen + day,
    views: [{ ...view(111111), at: seen + 2 * day }],
  };
  const control = { ...b, issue: 4, publishedAt: seen + day, served: "claude", fallback: null };
  const report = trial({
    ...first,
    pairs: [...first.pairs, [later, control]],
    outcomes: [{ ...label(111111), start: episode(1, 15) }],
  });
  expect(report.coverage).toMatchObject({
    pairs: 2,
    titles: 1,
    uniqueViews: 2,
    repeatedTitles: 1,
    crossovers: 0,
  });
  expect(report.assigned.local.starts14).toMatchObject({ eligible: 1, hits: 0 });
  expect(report.excludingCrossovers).toEqual(report.assigned);
});
