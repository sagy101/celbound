import { expect, it } from "vitest";
import { assign, syntheticCalendar } from "./trial-assignment";
import { trial, verifiedTrial } from "./trial";

const day = 86_400_000;

// Isolate timing. Every edition has a distinct title, an immediate qualifying
// view and a complete follow-up. No title overlap can join two pairs here.
function timing(gap: number) {
  const calendar = syntheticCalendar();
  calendar.editions = calendar.editions.slice(0, 40).map((edition, i) => ({
    ...edition,
    eligible: true,
    publishedAt: Date.UTC(2026, 0, 1) + day * (gap * Math.floor(i / 2) + (i % 2) / 2),
  }));
  const schedule = assign(calendar);
  const last = calendar.editions.at(-1);
  if (!last) throw Error("Missing final edition");
  const asOf = last.publishedAt + 30 * day + 1;
  const pairs = schedule.pairs.map((pair) =>
    pair.map((edition) => ({
      ...edition,
      served: edition.assigned,
      fallback: null,
      views: [
        {
          id: edition.issue,
          tmdbId: edition.issue,
          at: edition.publishedAt + 1,
          position: 1,
          lead: true,
          foreground: true,
          priorWatches: 0,
          kind: "action",
        },
      ],
    })),
  );
  const outcomes = calendar.editions.map(({ issue, publishedAt }) => {
    const episode = (n: number, days: number) => ({
      at: publishedAt + 1 + days * day,
      source: "manual",
      action: "episode",
      seasonNumber: 1,
      episodeNumber: n,
      priorWatches: n - 1,
      undone: false,
    });
    return {
      tmdbId: issue,
      followedThrough: asOf,
      start: episode(1, 14),
      continuation: episode(2, 30),
      addedAt: null,
      dismissedAt: null,
      earlyDropAt: null,
    };
  });
  return verifiedTrial(
    { version: 1, source: "synthetic", pairs, asOf, outcomes },
    calendar,
    schedule,
  );
}

it.each([
  [1, 1, 1],
  [14, 1, 1],
  [15, 20, 1],
  [30, 20, 1],
  [31, 20, 20],
] as const)(
  "counts independent windows when edition pairs begin %i days apart",
  (gap, starts, continuations) => {
    const result = timing(gap);
    expect(result.assigned.paired.starts14).toMatchObject({ matched: 20, groups: starts });
    expect(result.assigned.paired.continuation30).toMatchObject({
      matched: 20,
      groups: continuations,
    });
    expect(result.verdict).toBe("inconclusive");
  },
);

it.each([
  [0, 24], // The next calendar entry is skipped.
  [1, 12], // The next eligible edition belongs to another pair.
  [3, 24], // The last edition closes after one day.
] as const)("closes scheduled edition %i after %i hours", (index, hours) => {
  const calendar = syntheticCalendar();
  calendar.editions = calendar.editions.slice(0, 5).map((e, i) => ({
    ...e,
    publishedAt: Date.UTC(2026, 0, 1) + (i * day) / 2,
  }));
  const schedule = assign(calendar);
  const selected = schedule.pairs.flat()[index];
  if (!selected) throw Error("Missing scheduled edition");
  const closes = selected.publishedAt + hours * 3600000;
  const view = (at: number) => ({
    id: selected.issue,
    tmdbId: selected.issue,
    at,
    position: 1,
    lead: true,
    foreground: true,
    priorWatches: 0,
    kind: "action",
  });
  function observations(...times: number[]) {
    const pairs = schedule.pairs.map((pair) =>
      pair.map((edition) => ({
        ...edition,
        served: edition.assigned,
        fallback: null,
        views: edition === selected ? times.map(view) : [],
      })),
    );
    return { version: 1, source: "synthetic", pairs, asOf: closes + 30 * day, outcomes: [] };
  }
  const valid = observations(selected.publishedAt, closes - 1);
  expect(verifiedTrial(valid, calendar, schedule).coverage.uniqueViews).toBe(1);
  const background = observations(closes);
  const late = background.pairs.flat()[index]?.views[0];
  if (!late) throw Error("Missing exposure");
  late.foreground = false;
  expect(trial(background).coverage.uniqueViews).toBe(0);
  expect(() => verifiedTrial(background, calendar, schedule)).toThrow(/outside scheduled edition/);
  const repeat = observations(selected.publishedAt, closes);
  expect(trial(repeat).coverage.uniqueViews).toBe(1);
  expect(() => verifiedTrial(repeat, calendar, schedule)).toThrow(/outside scheduled edition/);
  expect(() => verifiedTrial(observations(closes + 1), calendar, schedule)).toThrow(
    /outside scheduled edition/,
  );
});

it.each([
  { position: 2, lead: false },
  { position: 1, lead: true },
])("rejects conflicting first placement in either alias order %j", (placement) => {
  const calendar = syntheticCalendar();
  calendar.editions = calendar.editions.slice(0, 3);
  const schedule = assign(calendar);
  const [first, last] = schedule.pairs.flat();
  if (!first || !last) throw Error("Missing scheduled pair");
  const view = {
    id: 1,
    tmdbId: 91,
    at: first.publishedAt + 1000,
    position: 1,
    lead: false,
    foreground: true,
    priorWatches: 0,
    kind: "action",
  };
  const alias = { ...view, id: 2, ...placement };
  const asOf = last.publishedAt;
  function observations(...views: (typeof view)[]) {
    const pairs = schedule.pairs.map((pair) =>
      pair.map((edition) => ({
        ...edition,
        served: edition.assigned,
        fallback: null,
        views: edition === first ? views : [],
      })),
    );
    return { version: 1, source: "synthetic", pairs, asOf, outcomes: [] };
  }
  for (const input of [observations(view, alias), observations(alias, view)]) {
    expect.soft(() => trial(input)).toThrow(/conflicting placement/i);
    expect.soft(() => verifiedTrial(input, calendar, schedule)).toThrow(/conflicting placement/i);
  }
  const valid = observations(
    { ...alias, at: view.at + 1 },
    { ...alias, foreground: false },
    view,
    { ...view },
    { ...view, id: 3 },
  );
  const report = verifiedTrial(valid, calendar, schedule);
  expect(report.coverage).toMatchObject({ uniqueViews: 1, unqualified: 1 });
  expect(report.assigned[first.assigned].positions).toEqual([1, 0, 0, 0, 0, 0]);
});
