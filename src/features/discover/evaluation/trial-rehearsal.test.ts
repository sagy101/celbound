import { expect, it } from "vitest";
import { assign, syntheticCalendar } from "./trial-assignment";
import { observationDigest, rehearse, type ObservationWindow } from "./trial-rehearsal";

const day = 86_400_000;
const base = Date.UTC(2026, 0, 1);
function fixture(count = 1) {
  const calendar = syntheticCalendar();
  calendar.editions = calendar.editions.slice(0, count * 2).map((edition, i) => ({
    ...edition,
    eligible: true,
    publishedAt: base + day * (31 * Math.floor(i / 2) + (i % 2) / 2),
  }));
  const schedule = assign(calendar);
  const coverage = new Map<string, ObservationWindow>();
  const trial = rehearse(calendar, schedule, base - 1, coverage);
  const issues = schedule.pairs.flat().map(({ issue, publishedAt, assigned }) => ({
    issue,
    publishedAt,
    assigned,
    served: "local",
    fallback: assigned === "claude" ? "unavailable" : null,
    views: [
      {
        id: issue,
        tmdbId: issue,
        at: publishedAt + 1,
        position: 1,
        lead: true,
        foreground: true,
        priorWatches: 0,
        kind: "action",
      },
    ],
  }));
  // The fictional custodian knows the uninterrupted histories independently of
  // recorder pauses. No evidence is included in the returned checkpoint.
  function confirm(edition: object, row: { followedThrough: number }) {
    coverage.set(observationDigest(schedule.calendarHash, edition, row), {
      from: base,
      through: row.followedThrough,
    });
  }
  for (const edition of issues)
    for (const days of [14, 30])
      confirm(edition, follow(edition.issue, edition.publishedAt + 1, days));
  return { trial, calendar, schedule, issues, coverage, confirm };
}

function follow(issue: number, at: number, days: number) {
  const episode = (n: number, elapsed: number) => ({
    at: at + elapsed * day,
    source: "manual",
    action: "episode",
    seasonNumber: 1,
    episodeNumber: n,
    priorWatches: n - 1,
    undone: false,
  });
  return {
    tmdbId: issue,
    followedThrough: at + days * day,
    start: days >= 14 ? episode(1, 14) : null,
    continuation: days >= 30 ? episode(2, 30) : null,
    addedAt: null,
    dismissedAt: null,
    earlyDropAt: null,
  };
}

function run(interrupt: boolean) {
  const { trial, issues } = fixture(20);
  let now = base;
  for (const [i, issue] of issues.entries()) {
    now = issue.publishedAt + 1;
    trial.record(now, issue);
    if (interrupt) {
      const copy = trial.pause(now);
      expect(JSON.stringify(copy)).not.toMatch(/seed|policyHash|snapshot|assigned|publishedAt/);
      expect(() => trial.report(now)).toThrow();
      trial.resume(now, structuredClone(copy));
    }
    if (i % 2 === 0) continue;
    for (const days of [14, 30]) {
      now = issue.publishedAt + 1 + days * day;
      for (const entry of issues.slice(i - 1, i + 1))
        trial.follow(now, follow(entry.issue, entry.publishedAt + 1, days));
    }
  }
  return trial.report(now);
}

it("resumes after every edition and reconstructs a sparse 20-pair schedule including fallback", () => {
  const report = run(true);
  expect(report).toEqual(run(false));
  expect(report).toMatchObject({
    assignmentVerified: true,
    apiCalls: 0,
    verdict: "inconclusive",
    coverage: { pairs: 20, titles: 40 },
    assigned: {
      claude: { fallbacks: 20, starts14: { hits: 20 }, continuation30: { hits: 20 } },
      paired: { starts14: { groups: 20 }, continuation30: { groups: 20 } },
    },
  });
});

it("keeps missing evidence pending, replaces a follow-up and rejects stale updates", () => {
  const { trial, issues } = fixture();
  for (const issue of issues) trial.record(issue.publishedAt + 1, issue);
  const at = base + 1;
  const now = at + day * 30 + 1;
  trial.follow(now, follow(900001, at, 14));
  expect(trial.report(now).assigned.paired.starts14.pending).toBe(1);
  const paused = trial.pause(now);
  trial.resume(now, paused);
  trial.follow(now, follow(900001, at, 30));
  expect(() => {
    trial.follow(now, follow(900001, at, 14));
  }).toThrow();
  expect(() => {
    trial.follow(now, { ...follow(900001, at, 30), followedThrough: now });
  }).toThrow();
  expect(() => {
    trial.follow(now, follow(900099, at, 14));
  }).toThrow();
  expect(trial.pause(now).outcomes).toHaveLength(1);
});

it("refuses a stale backup, tampering, rollback and assignment drift", () => {
  const { trial, issues } = fixture();
  const first = issues[0];
  if (!first) throw Error("Missing issue");
  const before = trial.pause(base);
  trial.resume(base, before);
  expect(() => {
    trial.record(base + 1, { ...first, issue: 777 });
  }).toThrow();
  expect(() => {
    trial.record(base + 1, { ...first, email: "extra" });
  }).toThrow();
  trial.record(base + 1, first);
  expect(() => {
    trial.record(base + 1, first);
  }).toThrow();
  expect(() => trial.pause(base)).toThrow();
  expect(() => trial.report(base + 1)).toThrow();
  const after = trial.pause(base + 1);
  expect(() => {
    trial.resume(base + 1, before);
  }).toThrow();
  expect(() => {
    trial.resume(base + 1, { ...after, calendarHash: "wrong" });
  }).toThrow();
  trial.resume(base + 1, after);
});

it.each(["withdraw", "expire"])(
  "cannot recover a paused copy after %s even on clock rollback",
  (mode) => {
    const { trial, issues } = fixture();
    for (const issue of issues) trial.record(issue.publishedAt + 1, issue);
    const now = base + day;
    const backup = trial.pause(now);
    if (mode === "withdraw") trial.withdraw();
    else
      expect(() => {
        trial.resume(base + day / 2 + 31 * day, backup);
      }).toThrow();
    expect(() => {
      trial.resume(now, backup);
    }).toThrow();
    expect(() => trial.report(now)).toThrow();
  },
);

it("binds assignment before publication and rejects substituted calendars", () => {
  const { calendar, schedule, trial, issues } = fixture();
  expect(() => rehearse(calendar, schedule, base, new Map())).toThrow();
  for (const issue of issues) trial.record(issue.publishedAt + 1, issue);
  calendar.policyHash = "c".repeat(64);
  expect(() => trial.report(base + day)).toThrow();
});

it("refuses to recover, record or revise evidence under a substituted policy", () => {
  const { calendar, trial, issues } = fixture();
  const [first, second] = issues;
  if (!first || !second) throw Error("Missing pair");
  const original = calendar.policyHash;
  const changed = "c".repeat(64);
  const seen = first.publishedAt + 1;
  trial.record(seen, first);
  const saved = trial.pause(seen);
  calendar.policyHash = changed;
  expect(() => {
    trial.resume(seen, saved);
  }).toThrow();
  calendar.policyHash = original;
  trial.resume(seen, saved);

  const next = second.publishedAt + 1;
  calendar.policyHash = changed;
  expect(() => {
    trial.record(next, second);
  }).toThrow();
  calendar.policyHash = original;
  trial.record(next, second);
  trial.follow(seen + 14 * day, follow(first.issue, seen, 14));
  const now = seen + 30 * day;
  calendar.policyHash = changed;
  expect(() => {
    trial.follow(now, follow(first.issue, seen, 30));
  }).toThrow();
  calendar.policyHash = original;
  expect(trial.report(now).assigned[first.assigned].continuation30.pending).toBe(1);
  trial.follow(now, follow(first.issue, seen, 30));
  expect(trial.report(now).assigned[first.assigned].continuation30.hits).toBe(1);
});

it("retains a same-day crossover across a restart without extending the first view's window", () => {
  const { trial, issues } = fixture();
  const [first, second] = issues;
  const alias = second?.views[0];
  if (!first || !second || !alias) throw Error("Missing pair");
  const seen = first.publishedAt + 1;
  trial.record(seen, first);
  const copy = trial.pause(seen);
  trial.resume(second.publishedAt, copy);
  const closes = second.publishedAt + day;
  const repeat = { ...alias, tmdbId: first.issue };
  expect(() => {
    trial.record(closes, { ...second, views: [{ ...repeat, at: closes }] });
  }).toThrow();
  trial.record(closes, { ...second, views: [repeat] });
  const now = seen + 30 * day + 1;
  expect(() => {
    trial.follow(now, { ...follow(first.issue, seen, 30), followedThrough: now });
  }).toThrow();
  trial.follow(now, follow(first.issue, seen, 30));
  const report = trial.report(now);
  expect(report.coverage).toMatchObject({
    titles: 1,
    uniqueViews: 2,
    repeatedTitles: 1,
    crossovers: 1,
  });
  expect(report.assigned[first.assigned]).toMatchObject({
    starts14: { eligible: 1, hits: 1 },
    continuation30: { eligible: 1, hits: 1 },
  });
  expect(report.assigned[second.assigned].titles).toBe(0);
  expect(report.excludingCrossovers[first.assigned].titles).toBe(0);
});

it("refuses an unqualified or repeated view, a late view and conflicting title aliases", () => {
  const { trial, issues } = fixture();
  const [first, second] = issues;
  const view = first?.views[0];
  if (!first || !second || !view) throw Error("Missing view");
  const next = second.publishedAt;
  expect(() => {
    trial.record(next, { ...first, views: [{ ...view, foreground: false }] });
  }).toThrow();
  expect(() => {
    trial.record(next, { ...first, views: [view, view] });
  }).toThrow();
  expect(() => {
    trial.record(next, { ...first, views: [{ ...view, at: next }] });
  }).toThrow();
  trial.record(next, first);
  expect(() => {
    trial.record(next + 1, { ...second, views: [{ ...view, at: next + 1, tmdbId: 2 }] });
  }).toThrow();
  trial.record(next + 1, second);
  expect(trial.report(next + 1).coverage.titles).toBe(2);
});

it("ends access to active evidence on withdrawal or exact expiry", () => {
  for (const mode of ["withdraw", "expire"]) {
    const { trial, issues } = fixture();
    for (const issue of issues) trial.record(issue.publishedAt + 1, issue);
    const deadline = base + day / 2 + 31 * day;
    expect(trial.report(deadline - 1).coverage.titles).toBe(2);
    if (mode === "withdraw") trial.withdraw();
    expect(() => trial.report(mode === "withdraw" ? deadline - 1 : deadline)).toThrow();
  }
});

it("reports mature outcomes during collection without revealing assignments or scoring a partial trial", () => {
  const { trial, issues, confirm } = fixture(2);
  const [first, second, third, fourth] = issues;
  if (!first || !second || !third || !fourth) throw Error("Missing editions");
  const at = first.publishedAt + 1;
  const empty = { eligible: 0, hits: 0, pending: 0, rate: null };
  expect(trial.progress(at)).toEqual({
    source: "synthetic",
    editions: { recorded: 0, scheduled: 4 },
    titles: 0,
    starts14: empty,
    continuation30: empty,
  });
  trial.record(at, first);
  expect(trial.progress(at).starts14).toEqual({ ...empty, pending: 1 });
  trial.record(second.publishedAt + 1, second);
  const deadline = at + 14 * day;
  const start = follow(first.issue, at, 14);
  const early = {
    ...start,
    followedThrough: deadline - 1,
    start: { ...start.start, at: at + 1 },
  };
  confirm(first, early);
  trial.follow(deadline - 1, early);
  expect(trial.progress(deadline - 1).starts14).toEqual({ ...empty, pending: 2 });
  trial.follow(deadline, start);
  const week = trial.progress(at + 21 * day);
  expect(week).toEqual({
    source: "synthetic",
    editions: { recorded: 2, scheduled: 4 },
    titles: 2,
    starts14: { eligible: 1, hits: 1, pending: 1, rate: 1 },
    continuation30: { ...empty, pending: 1 },
  });
  expect(() => trial.report(at + 21 * day)).toThrow("Incomplete trial");
  const copy = trial.pause(at + 21 * day);
  expect(() => trial.progress(at + 21 * day)).toThrow();
  trial.resume(at + 21 * day, copy);
  expect(trial.progress(at + 28 * day)).toEqual(week);
  trial.follow(at + 30 * day, follow(first.issue, at, 30));
  const quiet = { ...follow(second.issue, second.publishedAt + 1, 14), start: null };
  confirm(second, quiet);
  trial.follow(at + 30 * day, quiet);
  const repeat = third.views[0];
  if (!repeat) throw Error("Missing view");
  trial.record(third.publishedAt + 1, { ...third, views: [{ ...repeat, tmdbId: first.issue }] });
  const next = trial.progress(third.publishedAt + 1);
  expect(next).toEqual({
    source: "synthetic",
    editions: { recorded: 3, scheduled: 4 },
    titles: 2,
    starts14: { eligible: 2, hits: 1, pending: 0, rate: 0.5 },
    continuation30: { eligible: 1, hits: 1, pending: 0, rate: 1 },
  });
  trial.record(fourth.publishedAt, { ...fourth, views: [] });
  expect(trial.progress(fourth.publishedAt).editions.recorded).toBe(4);
  expect(trial.report(fourth.publishedAt).coverage.titles).toBe(2);
  trial.withdraw();
  expect(() => trial.progress(fourth.publishedAt)).toThrow();
});

it.each([14, 30])("leaves day %i pending without independent observation", (days) => {
  const { trial, issues, coverage } = fixture();
  coverage.clear();
  for (const entry of issues) trial.record(entry.publishedAt + 1, entry);
  const now = base + 1 + days * day;
  trial.follow(now, follow(900001, base + 1, days));
  expect(trial.progress(now).starts14).toMatchObject({ eligible: 0, pending: 2 });
  expect(trial.report(now).assigned.paired.starts14.matched).toBe(0);
});

it.each([14, 30])("keeps verified progress through a six-hour gap before day %i", (days) => {
  const { trial, schedule, issues, coverage, confirm } = fixture();
  const [first, second] = issues;
  if (!first || !second) throw Error("Missing pair");
  const seen = first.publishedAt + 1;
  const deadline = seen + days * day;
  for (const issue of issues) trial.record(issue.publishedAt + 1, issue);
  coverage.clear();
  const earlier = follow(first.issue, seen, days - 1);
  confirm(first, earlier);
  trial.follow(earlier.followedThrough, earlier);
  const saved = trial.pause(deadline - 7 * 3_600_000);
  const resumed = deadline - 3_600_000;
  trial.resume(resumed, structuredClone(saved));

  // Endpoint-only evidence lost a watch in the gap. Neither this tail
  // nor a verified prefix ending one millisecond short can establish a miss.
  const lost = { ...follow(first.issue, seen, days), start: null, continuation: null };
  const key = observationDigest(schedule.calendarHash, first, lost);
  for (const interval of [
    { from: resumed, through: deadline },
    { from: seen, through: deadline - 1 },
    { from: seen, through: deadline + 1 },
  ]) {
    coverage.set(key, interval);
    expect(trial.follow(deadline, lost)).toBe(false);
  }
  const next = follow(second.issue, second.publishedAt + 1, days);
  confirm(second, next);
  trial.follow(next.followedThrough, next);
  const metric = days === 14 ? "starts14" : "continuation30";
  expect(trial.progress(next.followedThrough)[metric]).toMatchObject({
    eligible: 1,
    hits: 1,
    pending: 1,
  });
  if (days === 30) expect(trial.progress(next.followedThrough).starts14.hits).toBe(2);
  expect(trial.report(next.followedThrough).assigned.paired[metric]).toMatchObject({
    matched: 0,
    pending: 1,
    difference: null,
    interval: null,
  });

  const restored = follow(first.issue, seen, days);
  const event = days === 14 ? restored.start : restored.continuation;
  if (!event) throw Error("Missing independent observation");
  event.at = resumed - 1;
  confirm(first, restored);
  expect(trial.follow(next.followedThrough, restored)).toBe(true);
  expect(trial.report(next.followedThrough).assigned.paired[metric]).toMatchObject({
    matched: 1,
    pending: 0,
    difference: 0,
  });
});

it("checks the exact witness for a proposal and again when recovering a verified checkpoint", () => {
  const { trial, issues, coverage, confirm } = fixture();
  const first = issues[0];
  const view = first?.views[0];
  if (!first || !view) throw Error("Missing first view");
  trial.record(view.at, first);
  coverage.clear();
  const row = follow(first.issue, view.at, 14);
  const now = row.followedThrough;
  const span = { from: view.at, through: now };
  coverage.set(observationDigest("a".repeat(64), first, row), span);
  confirm({ ...first, issue: first.issue + 1 }, row);
  confirm({ ...first, views: [{ ...view, id: 42 }] }, row);
  const different = { ...row, addedAt: view.at + 1 };
  confirm(first, different);
  expect(trial.follow(now, row)).toBe(false);
  expect(trial.progress(now).starts14.pending).toBe(1);
  confirm(first, row);
  expect(trial.follow(now, row)).toBe(true);
  const saved = trial.pause(now);
  coverage.clear();
  expect(() => {
    trial.resume(now, saved);
  }).toThrow(/coverage/);
  expect(() => trial.progress(now)).toThrow();
  confirm(first, row);
  trial.resume(now, saved);
  expect(trial.progress(now).starts14.hits).toBe(1);
});

it("withholds active scores if the custodian loses evidence, then restores them", () => {
  const { trial, issues, coverage } = fixture();
  const now = base + 15 * day;
  for (const issue of issues) trial.record(issue.publishedAt + 1, issue);
  for (const issue of issues)
    expect(trial.follow(now, follow(issue.issue, issue.publishedAt + 1, 14))).toBe(true);
  const evidence = new Map(coverage);
  coverage.clear();
  expect(() => trial.progress(now)).toThrow(/coverage/);
  expect(() => trial.report(now)).toThrow(/coverage/);
  for (const [key, span] of evidence) coverage.set(key, span);
  expect(trial.progress(now).starts14.hits).toBe(2);
  expect(trial.report(now).assigned.paired.starts14.matched).toBe(1);
});
