import { expect, test } from "vitest";
import { analyzeResearch } from "./analysis.ts";
import { researchEvent, type ResearchEvent } from "./events.ts";
import type { TrackingEvent } from "./tracking-event.ts";

const day = 86400000;
const at = (d: number) => Date.UTC(2025, 0, 1) + d * day;
const time = (d: number) => new Date(at(d)).toISOString();
const date = (d: number) => time(d).slice(0, 10);

function fixture(tmdbId = 1, added = 1) {
  const events: ResearchEvent[] = [];
  const membership = { tmdbId, addedAt: time(added) };
  function push(d: number, payload: ResearchEvent["payload"]) {
    events.push({
      version: 1,
      id:
        "00000000-0000-4000-8000-" +
        String(tmdbId * 1000000 + added * 1000 + events.length).padStart(12, "0"),
      interval: "00000000-0000-4000-8000-000000000002",
      scope: payload.kind === "exposure" ? "seasonal" : "library",
      at: at(d),
      payload,
    });
  }
  function add(source: "search" | "direct" | "discover" = "search", animeId: number | null = null) {
    push(added, {
      ...membership,
      kind: "actions",
      action: "add",
      source,
      animeId,
      progress: "nothing",
    });
  }
  function view(
    d: number,
    type: "dwell" | "action" | "play" = "dwell",
    animeId = 10,
    position = 1,
  ) {
    push(d, {
      kind: "exposure",
      issue: "00000000-0000-4000-8000-000000000001",
      section: animeId === 10 ? "picks" : "sequels",
      observation: {
        type,
        tmdbId,
        animeId,
        wildcard: false,
        position,
        publishedPosition: position + 1,
        lead: position === 1,
      },
    });
  }
  function track(
    d: number,
    n: number,
    total: number,
    options: Partial<TrackingEvent> = {},
    weekly = false,
  ) {
    const airDate = date(weekly ? (n - 1) * 7 + 7 : 0);
    const latestAirDate = date(weekly ? Math.floor(d / 7) * 7 : 0);
    const aired = weekly ? Math.min(total, Math.floor(d / 7)) : total;
    const mark: TrackingEvent = {
      ...membership,
      kind: "tracking",
      actionAt: at(d),
      gesture: "single",
      priorWatches: n - 1,
      watched: n,
      regular: total,
      aired,
      backlog: aired - n,
      latestAirDate,
      ended: true,
      priorStatus: null,
      currentStatus: null,
      seasons: [
        {
          seasonNumber: 1,
          regular: total,
          watched: n,
          aired,
          latestAirDate,
          knownRuntime: total,
          knownDates: total,
          episodeSetHash: "a".repeat(64),
        },
      ],
      changes: [
        {
          episodeId: 100 + n,
          seasonNumber: 1,
          episodeNumber: n,
          active: true,
          airDate,
          runtime: 24,
          before: null,
          after: { watched: true, revision: time(d), source: "manual" },
        },
      ],
      ...options,
    };
    push(d, mark);
    return mark;
  }
  return { events, push, view, add, track, membership };
}

test("isolates forced weekly waits from the same fully released marking dates", () => {
  const box = fixture(),
    weekly = fixture(2);
  for (const f of [box, weekly]) {
    f.add();
    for (const n of [1, 2, 3]) f.track(n * 7, n, 3, {}, f === weekly);
  }
  const report = analyzeResearch([...box.events, ...weekly.events], at(90), 0);
  expect(report.memberships[0]?.seasons).toMatchObject([
    { fullyReleased: true, adjustedDays: 14, daysPerTransition: 7, elapsedMs: 14 * day },
  ]);
  expect(report.memberships[1]?.seasons).toMatchObject([
    {
      fullyReleased: false,
      adjustedDays: 0,
      daysPerTransition: null,
      releaseDayReturns: 2,
      finaleLagDays: 0,
    },
  ]);
});

test("a later exposure never refreshes the clock, both deadlines are inclusive", () => {
  const f = fixture();
  f.view(0);
  f.add();
  f.view(12, "action");
  f.track(14, 1, 3);
  f.track(30, 2, 3);
  expect(analyzeResearch(f.events, at(29), 0).exposures).toMatchObject([
    { start14: true, continuation30: null },
  ]);
  expect(analyzeResearch(f.events, at(30), 0).exposures).toMatchObject([
    { start14: true, continuation30: true },
  ]);
  expect(analyzeResearch(f.events, at(60), 1).exposures).toMatchObject([
    { start14: null, continuation30: null },
  ]);
});

test("months of marking, plans and a return after pause survive a private replay", () => {
  const a = fixture(),
    b = fixture(2, 2),
    c = fixture(3, 4);
  a.add();
  b.add();
  c.add();
  a.track(3, 1, 5);
  a.track(5, 1, 5, { gesture: "status", priorWatches: 1, changes: [], currentStatus: "paused" });
  a.track(65, 1, 5, { gesture: "status", priorWatches: 1, changes: [], priorStatus: "paused" });
  a.track(67, 2, 5);
  a.track(68, 3, 5);
  a.track(69, 4, 5);
  a.track(70, 5, 5);
  b.track(40, 1, 4);
  const events = [...a.events, ...b.events, ...c.events];
  const replay = researchEvent.array().parse(JSON.parse(JSON.stringify(events)));
  const result = analyzeResearch(replay, at(90), 0);
  expect(result).toEqual(analyzeResearch(events, at(90), 0));
  expect(result.memberships[0]).toMatchObject({
    marks: 5,
    binge: true,
    activeDays: 5,
    longestActiveRunDays: 4,
    fromReleaseDays: 3,
    peak72h: 4,
    longestGapMs: 64 * day,
    medianGapMs: day,
    catalogMinutes: 120,
    transitions: [
      { to: "paused" },
      { from: "paused", to: null, awayMs: 60 * day, nextMarkAt: at(67) },
    ],
    progress: { closed: "completed" },
  });
  expect(result.memberships[0]?.gaps[0]).toEqual({
    from: at(3),
    until: at(67),
    backlog: 4,
    activeElsewhere: true,
    resumed: true,
  });
  expect(result.memberships[1]).toMatchObject({
    fromAddMs: 38 * day,
    gaps: [{ from: at(40), until: at(90), backlog: 3, resumed: false }],
  });
  expect(result.context).toMatchObject({
    unfinishedPlans: 1,
    bingedSeries: 1,
    sinceLastMarkMs: 20 * day,
    activeSeries: 2,
    marks: 6,
  });
});

test("first removal, re-add, rapid drop and its reversal never grant two starts", () => {
  const f = fixture(),
    other = fixture(1, 20);
  f.view(0);
  f.add();
  f.track(2, 1, 4);
  f.track(3, 1, 4, { gesture: "status", priorWatches: 1, changes: [], currentStatus: "dropped" });
  f.track(4, 1, 4, { gesture: "status", priorWatches: 1, changes: [], priorStatus: "dropped" });
  f.track(5, 2, 4);
  f.track(6, 2, 4, { gesture: "status", priorWatches: 2, changes: [], currentStatus: "dropped" });
  f.push(7, {
    kind: "actions",
    action: "remove",
    ...f.membership,
    manualStatus: "dropped",
    priorVote: { choice: null, revision: 0 },
  });
  other.add();
  other.track(23, 1, 4);
  const result = analyzeResearch([...f.events, ...other.events], at(60), 0);
  expect(result.memberships).toMatchObject([
    {
      startAt: at(2),
      removedAt: at(7),
      transitions: [
        { earlyDrop: true, fraction: 0.25 },
        { to: null, awayMs: day },
        { earlyDrop: false, fraction: 0.5 },
      ],
    },
    { startAt: null, repeat: true },
  ]);
  expect(result.exposures).toMatchObject([{ excluded: "membership-change", start14: null }]);
});

test("undo restores the earlier single revision without manufacturing pace or a new start", () => {
  const f = fixture();
  f.add();
  const mark = f.track(10, 1, 2).changes[0];
  if (!mark) throw Error("Missing fixture");
  const unwatch = {
    ...mark,
    before: mark.after,
    after: { watched: false, revision: time(11), source: "manual" as const },
  };
  f.track(11, 1, 2, { changes: [unwatch], watched: 0, priorWatches: 1, backlog: 2 });
  expect(analyzeResearch(f.events, at(11), 0).memberships[0]?.marks).toBe(0);
  f.track(12, 1, 2, { gesture: "undo", changes: [{ ...mark, before: unwatch.after }] });
  f.track(13, 2, 2);
  expect(analyzeResearch(f.events, at(30), 0).memberships[0]).toMatchObject({
    startAt: at(10),
    continuationAt: at(13),
    marks: 2,
    seasons: [{ elapsedMs: null, excluded: "mixed-or-corrected" }],
  });
});

test("bulk, initial progress, missing or changed metadata and clock ties limit inference", () => {
  for (const gesture of ["through", "initialize", "season"] as const) {
    const f = fixture();
    f.view(0);
    f.add();
    f.track(2, 1, 2, { gesture });
    f.track(3, 2, 2);
    const result = analyzeResearch(f.events, at(40), 0);
    expect(result.memberships[0]).toMatchObject({
      startAt: null,
      marks: 1,
      seasons: [{ elapsedMs: null }],
    });
    expect(result.exposures[0]?.start14).toBeNull();
  }
  for (const fault of ["date", "set", "tie", "single"]) {
    const f = fixture();
    f.add();
    const m = f.track(2, 1, fault === "single" ? 1 : 2);
    if (fault !== "single") f.track(fault === "tie" ? 2 : 3, 2, 2);
    if (fault === "date" && m.changes[0]) m.changes[0].airDate = null;
    if (fault === "set" && m.seasons[0]) m.seasons[0].episodeSetHash = "b".repeat(64);
    expect(analyzeResearch(f.events, at(80), 0).memberships[0]?.seasons[0]?.elapsedMs).toBeNull();
  }
});

test("a preview alone cannot create an impression, repeated views and retries cannot multiply starts", () => {
  const f = fixture();
  f.view(0, "play");
  expect(analyzeResearch(f.events, at(40), 0).exposures).toEqual([]);
  f.view(1);
  f.view(5);
  f.view(8);
  const neutral = analyzeResearch([...f.events, ...f.events], at(40), 0, []);
  expect(neutral.exposures).toMatchObject([
    { at: at(1), views: 3, start14: false, continuation30: null },
  ]);
  const late = fixture(2, 5);
  late.view(0);
  late.add();
  late.track(15, 1, 3);
  expect(analyzeResearch(late.events, at(40), 0).exposures[0]?.start14).toBe(false);
  const prior = fixture(3);
  prior.add();
  prior.view(2);
  prior.track(3, 1, 3);
  expect(analyzeResearch(prior.events, at(40), 0).exposures[0]?.start14).toBeNull();
});

test("no release timing is inferred from a prior membership or a tied exposure", () => {
  const prior = fixture(),
    same = fixture(2);
  prior.track(2, 1, 2);
  prior.track(4, 2, 2);
  same.view(1);
  same.add();
  same.track(2, 1, 2);
  const report = analyzeResearch([...prior.events, ...same.events], at(80), 0);
  expect(report.memberships.find((m) => m.tmdbId === 1)).toMatchObject({
    startAt: null,
    marks: 2,
    seasons: [{ excluded: "prior-or-unknown", elapsedMs: null }],
  });
  expect(report.exposures).toMatchObject([{ start14: null, excluded: "prior-or-unknown" }]);
});

test("marks in one millisecond cannot prove continuation", () => {
  const f = fixture();
  f.view(0);
  f.add();
  f.track(3, 1, 2);
  f.track(3, 2, 2);
  const report = analyzeResearch(f.events, at(40), 0);
  expect(report.exposures).toMatchObject([{ start14: true, continuation30: null }]);
  expect(report.memberships[0]?.seasons[0]?.elapsedMs).toBeNull();
});

test("a late first input or second mark cannot leak into an earlier export", () => {
  const f = fixture(1, 2);
  f.view(0);
  f.add();
  f.track(4, 1, 2);
  f.track(31, 2, 2);
  const report = analyzeResearch(f.events, at(30), 0);
  expect(report.memberships[0]?.marks).toBe(1);
  expect(report.exposures).toMatchObject([{ start14: true, continuation30: false }]);
  expect(analyzeResearch(f.events, at(40), 0).exposures).toEqual(report.exposures);
});

test("catalog refresh can reopen a prior finish without creating a watch", () => {
  const f = fixture();
  f.track(50, 3, 4, {
    gesture: "catalog",
    priorWatches: 3,
    changes: [],
    catalogBefore: { regular: 3, aired: 3, backlog: 0, ended: true },
  });
  const result = analyzeResearch(researchEvent.array().parse(f.events), at(90), 0);
  expect(result.memberships[0]).toMatchObject({
    marks: 0,
    startAt: null,
    progress: { watched: 3, backlog: 1, closed: null },
    milestones: [{ at: at(50), gesture: "catalog", from: "completed", to: null }],
  });
});

test("a dated opening baseline distinguishes a prior member from no action", () => {
  const f = fixture();
  f.view(0);
  expect(analyzeResearch(f.events, at(40), 0, [1]).exposures).toMatchObject([
    { start14: null, excluded: "prior-or-unknown" },
  ]);
  expect(analyzeResearch(f.events, at(40), 0).exposures).toMatchObject([
    { start14: null, excluded: "prior-or-unknown" },
  ]);
  expect(analyzeResearch(f.events, at(40), 0, []).exposures).toMatchObject([
    { start14: false, excluded: null },
  ]);
  f.add();
  f.track(4, 1, 2);
  expect(analyzeResearch(f.events, at(40), 0, [1]).memberships[0]?.startAt).toBeNull();
});

test("two parts seen together in one issue cannot claim the same series start in either order", () => {
  for (const ids of [
    [30, 31],
    [31, 30],
  ]) {
    const f = fixture();
    for (const [i, id] of ids.entries()) f.view(0, "dwell", id, i + 1);
    f.add("discover", 30);
    f.track(3, 1, 2);
    const result = analyzeResearch(researchEvent.array().parse(f.events), at(40), 0, []);
    expect(result.memberships[0]?.startAt).toBe(at(3));
    expect(result.exposures).toMatchObject([
      {
        views: 2,
        excluded: "ambiguous",
        animeId: null,
        position: null,
        start14: null,
        releaseStart14: null,
      },
    ]);
  }
});

test.each([
  ["search", null, null],
  ["direct", null, null],
  ["discover", 31, null],
  ["discover", 30, true],
] as const)(
  "a %s Add of %s keeps series observations separate from release matches",
  (source, id, expected) => {
    const f = fixture();
    f.view(0, "action", 30, 2);
    f.view(0.5, "dwell", 31);
    f.add(source, id);
    f.track(5, 1, 2);
    f.track(6, 2, 2);
    const events = researchEvent.array().parse(f.events);
    const result = analyzeResearch(events, at(40), 0, []);
    expect(result.exposures).toMatchObject([
      {
        animeId: 30,
        section: "sequels",
        position: 2,
        publishedPosition: 3,
        lead: false,
        views: 2,
        addSource: source,
        addAnimeId: id,
        start14: true,
        continuation30: true,
        releaseStart14: expected,
      },
    ]);
    expect(analyzeResearch(events, at(12), 0, []).exposures[0]?.releaseStart14).toBeNull();
  },
);
