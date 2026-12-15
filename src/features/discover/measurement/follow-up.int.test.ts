import { expect, it, vi } from "vitest";
import { kv, shows } from "../../../db/schema";
import { getDatabase } from "../../../db/client";
import { changeEpisode, setManualStatus, setSeasonWatched } from "../../show/tracking";
import { undoWatchChange } from "../../show/watch-undo";
import { setFinishVote } from "../../show/finish-votes";
import { dismissPick, expireCards, rememberCard, rememberArchive } from "../state";
import { removeShow } from "../../show/server";
import { recordReaction } from "./record-reaction";
import { recordView, registerIssue } from "./exposure";
import {
  archiveView,
  clock,
  day,
  expose,
  id,
  library,
  pick,
  read,
  start,
} from "./measurement-fixture";

it.each([
  ["dismiss", 14, "dismissals14"],
  ["drop", 14, "earlyDrops14"],
  ["vote", 30, "positive30"],
] as const)("uses the decision time for %s through day %i", (action, days, field) => {
  for (const [elapsed, expected] of [
    [0, 0],
    [1, 1],
    [days * day, 1],
    [days * day + 1, 0],
  ] as const) {
    clock(0);
    expose();
    if (action === "dismiss") rememberCard(pick.id, id, {});
    else {
      library();
      if (action === "vote") setSeasonWatched(id, 1, true);
    }
    clock(0, elapsed);
    // Force the next revision past the decision time even before the clock moves.
    if (action === "drop") setManualStatus(id, null);
    const revision = action === "vote" ? setFinishVote(id, "down", 0).vote.revision : 0;
    const at = Date.now();
    const tick = vi
      .spyOn(Date, "now")
      .mockReturnValueOnce(at)
      .mockReturnValue(at + 1);
    try {
      if (action === "dismiss") dismissPick(pick.id, pick.tmdbId);
      else if (action === "drop") setManualStatus(id, "dropped");
      else setFinishVote(id, "up", revision);
    } finally {
      tick.mockRestore();
    }
    expect.soft(read().total.feedback[field], String(elapsed)).toBe(expected);
    getDatabase().delete(shows).run();
    getDatabase().delete(kv).run();
  }
});

it("links the actual dismissal to the viewed series after publication pointers expire", () => {
  expose();
  clock(1);
  rememberCard(pick.id, id, {});
  dismissPick(pick.id, pick.tmdbId);
  clock(3);
  expireCards();
  expose();
  const report = read();
  expect(report.total).toMatchObject({
    feedback: { tracked: 1, mature14: 1, dismissals14: 1, adds14: 0 },
  });
  expect(report.attribution.requested.claude).toMatchObject({ feedback: { dismissals14: 1 } });
  expect(report.attribution.served.local).toMatchObject({ feedback: { dismissals14: 1 } });
  expect(report.weeks[0]).toMatchObject({ feedback: { dismissals14: 1 } });
  expect(JSON.stringify(report)).not.toMatch(/901234|321345|Private|discover\//);
  expect(read(13).total).toMatchObject({ feedback: { mature14: 0, dismissals14: 0 } });
});

it("measures a real finish and revised vote, while respecting Clear and Undo", () => {
  expose();
  clock(1);
  library();
  clock(2);
  const { undoToken } = changeEpisode(1, true);
  if (!undoToken) throw Error("No undo token");
  clock(2, 1);
  const up = setFinishVote(id, "up", 0);
  expect(read().total).toMatchObject({
    feedback: { mature30: 1, completions30: 1, positive30: 1, negative30: 0 },
  });
  expect(read(29).total).toMatchObject({
    feedback: { mature30: 0, completions30: 0, positive30: 0 },
  });
  const down = setFinishVote(id, "down", up.vote.revision);
  expect(read().total).toMatchObject({ feedback: { positive30: 0, negative30: 1 } });
  setFinishVote(id, null, down.vote.revision);
  expect(read().total).toMatchObject({ feedback: { positive30: 0, negative30: 0 } });
  setFinishVote(id, "up", down.vote.revision + 1);
  expect(undoWatchChange(undoToken).restored).toBe(1);
  expect(read().total).toMatchObject({ feedback: { completions30: 0, positive30: 0 } });
});

it("never converts a catch-up into a completion after a catalog change or bulk mark", () => {
  expose();
  clock(1);
  library(1, "Returning Series");
  clock(2);
  expect(changeEpisode(1, true).milestone).toBe("caught-up");
  getDatabase().update(shows).set({ tmdbStatus: "Ended" }).run();
  expect(read().total).toMatchObject({ feedback: { completions30: 0 } });
  changeEpisode(1, false);
  setSeasonWatched(id, 1, true);
  expect(read().total).toMatchObject({ feedback: { completions30: 0 } });
});

it.each([
  [1, 1],
  [2, 0],
])("freezes progress when dropping after %i of four episodes", (watched, earlyDrops14) => {
  expose();
  clock(1);
  library(4);
  for (let i = 1; i <= watched; i++) changeEpisode(i, true);
  clock(14);
  setManualStatus(id, "dropped");
  clock(17);
  changeEpisode(3, true);
  expect(read().total).toMatchObject({ feedback: { earlyDrops14 } });
  setManualStatus(id, null);
  expect(read().total).toMatchObject({ feedback: { earlyDrops14: 0 } });
});

it.each([
  [2, 0],
  [3, day],
])(
  "keeps membership after dropping at %i of four episodes and re-adding %i ms later",
  (watched, delay) => {
    const db = getDatabase();
    const issue = registerIssue(db, [pick], "local");
    if (!issue) throw Error("Missing issue");
    // Search adds the series before a second device reports the existing recommendation.
    clock(0, 1);
    library(4);
    recordReaction(id, { kind: "added", at: Date.now() });
    clock(0, 2);
    recordView(db, { issue, id: pick.id, position: 1, lead: true, kind: "dwell" });
    clock(1);
    for (let i = 1; i <= watched; i++) changeEpisode(i, true);
    clock(2);
    setManualStatus(id, "dropped");
    expect(read().total.feedback.earlyDrops14).toBe(0);
    // The drop must prove membership even when the removal itself goes unmeasured.
    vi.stubEnv("DISCOVER_MEASUREMENT", "");
    removeShow(id);
    vi.stubEnv("DISCOVER_MEASUREMENT", "1");
    expect.soft(read().total.starts14.excluded).toBe(1);

    clock(2, delay);
    library(4);
    recordReaction(id, { kind: "added", at: Date.now() });
    clock(4);
    changeEpisode(1, true);
    clock(5);
    changeEpisode(2, true);
    expect(read().total).toMatchObject({
      starts14: { excluded: 1, eligible: 0, hits: 0 },
      continuation30: { eligible: 0, hits: 0 },
      feedback: { adds14: 1, earlyDrops14: 0 },
    });
  },
);

it("preserves the first Add when a late drop follows in the same millisecond", () => {
  expose();
  clock(1);
  library(4);
  recordReaction(id, { kind: "added", at: Date.now() });
  changeEpisode(1, true);
  changeEpisode(2, true);
  setManualStatus(id, "dropped");
  expect(read().total).toMatchObject({
    starts14: { excluded: 0, hits: 1 },
    feedback: { adds14: 1, earlyDrops14: 0 },
  });
});

it("does not restart follow-up for a repeat or invent prior coverage", () => {
  expose();
  clock(13);
  expose();
  clock(14, 1);
  rememberCard(pick.id, id, {});
  dismissPick(pick.id, pick.tmdbId);
  expect(read().total).toMatchObject({ feedback: { tracked: 1, dismissals14: 0 } });
  getDatabase().$client.exec("DELETE FROM kv WHERE key GLOB 'discover/follow/*'");
  expect(read().total).toMatchObject({ feedback: { tracked: 0, mature14: 0, mature30: 0 } });
});

it("preserves tracking on measurement failure and records no signal when disabled", () => {
  expose();
  clock(1);
  library(4);
  const db = getDatabase().$client;
  db.exec(
    "CREATE TRIGGER reject_follow BEFORE UPDATE ON kv WHEN new.key GLOB 'discover/follow/*' BEGIN SELECT RAISE(ABORT,'private failure'); END",
  );
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    setManualStatus(id, "dropped");
    expect(getDatabase().select().from(shows).get()?.manualStatus).toBe("dropped");
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private|901234/);
    vi.stubEnv("DISCOVER_MEASUREMENT", "");
    rememberCard(pick.id, id, {});
    dismissPick(pick.id, pick.tmdbId);
    expect(warn).toHaveBeenCalledOnce();
    expect(read().total).toMatchObject({ feedback: { earlyDrops14: 0, dismissals14: 0 } });
  } finally {
    db.exec("DROP TRIGGER reject_follow");
    warn.mockRestore();
  }
});

it.each([1, 80])(
  "preserves a dismissal when the first receipt expires after a day %i repeat",
  (repeat) => {
    expose();
    clock(repeat);
    expose();
    clock(repeat + 1);
    rememberCard(pick.id, id, {});
    dismissPick(pick.id, pick.tmdbId);
    expect(read(89).total).toMatchObject({ feedback: { dismissals14: repeat === 1 ? 1 : 0 } });
    clock(90);
    registerIssue(getDatabase(), [pick], "local");
    expect(read(Math.max(90, repeat + 30)).total).toMatchObject({
      titles: 1,
      feedback: { tracked: 1, mature14: 1, dismissals14: 1 },
    });
  },
);

it("withdraws completion and vote when a different episode is undone", () => {
  expose();
  clock(1);
  library(2);
  clock(2);
  const { undoToken } = changeEpisode(1, true);
  if (!undoToken) throw Error("No undo token");
  changeEpisode(2, true);
  setFinishVote(id, "up", 0);
  expect(read().total.feedback).toMatchObject({ completions30: 1, positive30: 1 });
  expect(undoWatchChange(undoToken).restored).toBe(1);
  expect(read().total.feedback).toMatchObject({ completions30: 0, positive30: 0 });
});
it("restores the original completion through two successive Undo operations", () => {
  expose();
  clock(1);
  library();
  clock(2);
  changeEpisode(1, true);
  setFinishVote(id, "up", 0);
  const undo = changeEpisode(1, false).undoToken;
  const redo = changeEpisode(1, true).undoToken;
  if (!undo || !redo) throw Error("No undo token");
  expect(undoWatchChange(redo, id, "same-tab").restored).toBe(1);
  expect(read().total.feedback).toMatchObject({ completions30: 0, positive30: 0 });
  expect(undoWatchChange(undo, id, "same-tab").restored).toBe(1);
  expect(read().total.feedback).toMatchObject({ completions30: 1, positive30: 1 });
});
it("retains an explicit vote after a bulk mark without duplicating the choice", () => {
  expose();
  clock(1);
  library(2);
  clock(2);
  setSeasonWatched(id, 1, true);
  const { vote } = setFinishVote(id, "down", 0);
  expect(read().total.feedback).toMatchObject({ completions30: 0, negative30: 1 });
  clock(31);
  setFinishVote(id, null, vote.revision);
  expect(read().total.feedback.negative30).toBe(0);
  const follow = getDatabase()
    .$client.prepare("SELECT value FROM kv WHERE key GLOB 'discover/follow/*'")
    .all();
  expect(JSON.stringify(follow)).not.toContain("down");
});
it.each([0, 1])(
  "checks the thirty-day deadline independently of logical watch revisions +%i ms",
  (ms) => {
    expose();
    clock(1);
    library();
    clock(30, ms);
    changeEpisode(1, true);
    setFinishVote(id, "up", 0);
    expect(read().total.feedback).toMatchObject({ completions30: 1 - ms, positive30: 1 - ms });
  },
);

it.each(["retained", "removed", "re-added"])(
  "uses a later Search Add to check %s membership without moving the original view",
  (state) => {
    expose();
    const db = getDatabase();
    // The first exposure predates follow-up collection.
    db.$client.exec("DELETE FROM kv WHERE key GLOB 'discover/follow/*'");
    clock(1);
    const issue = registerIssue(db, [pick], "local");
    if (!issue) throw Error("Missing second issue");
    recordView(db, { issue, id: pick.id, position: 1, lead: true, kind: "action" });
    function searchAdd(day: number) {
      clock(day);
      library(2);
      recordReaction(id, { kind: "added", at: Date.now() });
    }
    searchAdd(2);
    if (state !== "retained") {
      clock(3);
      removeShow(id);
      if (state === "re-added") searchAdd(4);
    }
    if (state !== "removed") {
      clock(5);
      changeEpisode(1, true);
      clock(6);
      changeEpisode(2, true);
    }
    const result = read();
    const hits = state === "retained" ? 1 : 0;
    expect(result.total).toMatchObject({
      titles: 1,
      starts14: { excluded: 1 - hits, hits },
      continuation30: { eligible: hits, hits },
      feedback: { tracked: 0, adds14: 0 },
    });
    expect(result.attribution.requested.claude).toEqual(result.total);
    expect(result.attribution.requested.local.titles).toBe(0);
    expect(read(90).total).toMatchObject({
      starts14: { excluded: 1 - hits, hits },
      feedback: { tracked: 1, adds14: 1 },
    });
  },
);

it.each([14, 30])("uses the time of a single tap at day %i after a simultaneous edit", (days) => {
  expose();
  clock(1);
  library(2);
  if (days === 30) {
    clock(2);
    changeEpisode(1, true);
  }
  clock(days);
  setManualStatus(id, null);
  const now = Date.now();
  const tick = vi
    .spyOn(Date, "now")
    .mockReturnValueOnce(now)
    .mockReturnValue(now + 1);
  const { undoToken } = changeEpisode(days === 14 ? 1 : 2, true);
  if (!undoToken) throw Error("Missing Undo");
  tick.mockRestore();
  const field = days === 14 ? "starts14" : "continuation30";
  expect(read().total[field].hits).toBe(1);
  expect(read(days).total[field].hits).toBe(1);
  if (days === 30) expect(read().total.feedback.completions30).toBe(1);
  clock(days, 1);
  undoWatchChange(undoToken);
  expect(read().total[field].hits).toBe(0);
  changeEpisode(days === 14 ? 1 : 2, true);
  expect(read().total[field].hits).toBe(0);
});

it.each([0, 5])(
  "credits the earliest server view despite a delayed commit and %i ms past each deadline",
  (ms) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    const db = getDatabase();
    const issue = registerIssue(db, [pick], "claude", start - day);
    const later = registerIssue(db, [pick], "local", start - day);
    if (!issue || !later) throw Error("Missing seasonal issues");
    const input = { issue, id: pick.id, position: 1, lead: true, kind: "action" as const };
    clock(0, 10);
    archiveView();
    recordView(db, { ...input, issue: later }, start + 20);
    clock(0, 30);
    library(2);
    recordReaction(id, { kind: "added", at: Date.now() });
    // A slower writer acquired its transaction after both views and the Add.
    recordView(db, input, start);
    clock(14, ms);
    changeEpisode(1, true);
    clock(30, ms);
    changeEpisode(2, true);
    const report = read();
    const hits = ms === 0 ? 1 : 0;
    expect(report.shared).toEqual({ titles: 1, tied: 0 });
    expect(report.archive.total.titles).toBe(0);
    expect(report.attribution.requested.claude).toMatchObject({
      titles: 1,
      starts14: { eligible: 1, hits },
      continuation30: { eligible: hits, hits },
      feedback: { adds14: 1, completions30: hits },
    });
  },
);

it("credits a dismissal tied with a repeat only after an earlier view is established", () => {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  clock(0, 10);
  archiveView();
  clock(0, 20);
  expose();
  rememberCard(pick.id, id, {});
  dismissPick(pick.id, id);
  expect(read().archive.total.feedback.dismissals14).toBe(1);
  clock(0);
  expose();
  const report = read();
  expect(report.archive.total.titles).toBe(0);
  expect(report.total.feedback.dismissals14).toBe(1);
});

it("ignores an exact first-view tie without hiding a subsequent Add or dismissal", () => {
  expose();
  for (const elapsed of [0, 1]) {
    clock(0, elapsed);
    recordReaction(id, { kind: "added", at: Date.now() });
    recordReaction(id, { kind: "dismissed", at: Date.now() });
    expect(read().total.feedback).toMatchObject({ adds14: elapsed, dismissals14: elapsed });
  }
});

it("replaces a later archive tie on a delayed commit without inventing legacy feedback", () => {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  clock(0, 20);
  archiveView(6);
  archiveView(7);
  getDatabase().$client.exec("DELETE FROM kv WHERE key GLOB 'discover/follow/*'");
  clock(0);
  archiveView(8);
  expect(read().archive).toMatchObject({
    ambiguousTitles: 0,
    later: { titles: 1, feedback: { tracked: 0 } },
  });
  archiveView(6);
  expect(read().archive.ambiguousTitles).toBe(1);
});

it.each([0, 1])(
  "checks existing reactions against a delayed commit at the corrected deadlines + %i ms",
  (ms) => {
    const db = getDatabase();
    const issue = registerIssue(db, [pick], "local");
    if (!issue) throw Error("Missing issue");
    const input = { issue, id: pick.id, position: 1, lead: true, kind: "action" as const };
    recordView(db, input, start + 10);
    clock(14, ms);
    library();
    recordReaction(id, { kind: "added", at: Date.now() });
    recordReaction(id, { kind: "dismissed", at: Date.now() });
    clock(30, ms);
    changeEpisode(1, true);
    setFinishVote(id, "up", 0);
    recordView(db, input, start);
    expect(read().total.feedback).toMatchObject({
      tracked: 1,
      adds14: 1 - ms,
      dismissals14: 1 - ms,
      completions30: 1 - ms,
      positive30: 1 - ms,
    });
  },
);

it("rolls back a delayed commit when its follow-up cannot move with it", () => {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  clock(0, 20);
  archiveView(7);
  const sql = getDatabase().$client;
  sql.exec(
    "CREATE TRIGGER block_move BEFORE UPDATE ON kv WHEN new.key GLOB 'discover/follow/*' BEGIN SELECT RAISE(ABORT,'blocked move'); END",
  );
  try {
    clock(0);
    expect(() => {
      archiveView(6);
    }).toThrow(/blocked move/);
    expect(read().archive.later.titles).toBe(1);
  } finally {
    sql.exec("DROP TRIGGER block_move");
  }
});

it("keeps archive follow-up separate through a repeat and both exact deadlines", () => {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  archiveView();
  clock(0, 1);
  archiveView(6);
  clock(1);
  archiveView(6);
  clock(14);
  library(2);
  changeEpisode(1, true);
  clock(30);
  changeEpisode(2, true);
  const report = read(30);
  expect(report.total.titles).toBe(0);
  expect(report.coverage.repeatedTitles).toBe(0);
  expect(report.weeks).toEqual([]);
  expect(report.archive).toMatchObject({
    total: { titles: 1, starts14: { hits: 1 }, continuation30: { hits: 1 } },
    firstSix: { titles: 0 },
    later: { titles: 1 },
    repeatedTitles: 1,
  });
  expect(JSON.stringify(report)).not.toContain(String(id));
});

it.each(["season", "archive", "tie"] as const)(
  "assigns only the first section across midnight (%s)",
  (first) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    clock(1, first === "tie" ? 0 : -1);
    if (first === "season") expose();
    else archiveView();
    clock(1);
    if (first === "season") archiveView();
    else expose();
    clock(2);
    recordReaction(id, { kind: "dismissed", at: Date.now() });
    const result = read();
    expect(result.shared).toEqual({ titles: 1, tied: first === "tie" ? 1 : 0 });
    expect(result.total.feedback.dismissals14).toBe(first === "season" ? 1 : 0);
    expect(result.archive.total.feedback.dismissals14).toBe(first === "archive" ? 1 : 0);
    expect(result.coverage.titles).toBe(first === "season" ? 1 : 0);
    expect(result.archive.total.titles).toBe(first === "archive" ? 1 : 0);
    expect(result.coverage.changedRequests).toBe(0);
  },
);

it("excludes a same-time archive placement tie from both slot groups and honors opt-out", () => {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  archiveView();
  archiveView(6);
  clock(1);
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "");
  recordReaction(id, { kind: "dismissed", at: Date.now() });
  expect(read().archive).toMatchObject({
    total: { titles: 1, feedback: { dismissals14: 0 } },
    firstSix: { titles: 0 },
    later: { titles: 0 },
    ambiguousTitles: 1,
  });
});

it.each(["seasonal", "archive"])("refuses stale archive feedback after %s remapping", (section) => {
  vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
  rememberArchive([{ ...pick, features: { Mystery: 1 } }]);
  archiveView();
  clock(0, 100);
  const corrected = { ...pick, tmdbId: id + 1 };
  if (section === "seasonal") rememberCard(pick.id, corrected.tmdbId, { Drama: 1 });
  else rememberArchive([{ ...corrected, features: { Drama: 1 } }]);
  const issue = registerIssue(
    getDatabase(),
    [corrected],
    section === "seasonal" ? "local" : "archive",
  );
  if (!issue) throw Error("Missing issue");
  recordView(getDatabase(), { issue, id: pick.id, position: 1, lead: false, kind: "action" });
  clock(0, 200);
  expect(() => {
    dismissPick(pick.id, id);
  }).toThrow(/changed/);
  expect(read().archive.total.feedback.dismissals14).toBe(0);
  expect(read().total.feedback.dismissals14).toBe(0);
  dismissPick(pick.id, corrected.tmdbId);
  const report = read();
  expect(
    (section === "seasonal" ? report.total : report.archive.firstSix).feedback.dismissals14,
  ).toBe(1);
});
