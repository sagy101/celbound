import { expect, it, vi } from "vitest";
import { getDatabase } from "../../../db/client";
import { changeEpisode, setManualStatus, setSeasonWatched } from "../../show/tracking";
import { setFinishVote } from "../../show/finish-votes";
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

it.each(["tied Add", "completion", "early drop", "cleared vote", "dismissal"])(
  "keeps membership evidence from %s separate from reaction credit after removal and re-add",
  (signal) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    const prior = signal !== "dismissal";
    if (prior && signal !== "tied Add") library(3);
    clock(0, 1);
    expose();
    if (signal === "tied Add") {
      library(3);
      recordReaction(id, { kind: "added", at: Date.now() });
    }
    clock(1);
    if (signal === "completion") {
      for (const episode of [1, 2, 3]) changeEpisode(episode, true);
    } else if (signal === "early drop") setManualStatus(id, "dropped");
    else if (signal === "cleared vote") {
      setSeasonWatched(id, 1, true);
      const { vote } = setFinishVote(id, "up", 0);
      setFinishVote(id, null, vote.revision);
    } else if (signal === "dismissal") recordReaction(id, { kind: "dismissed", at: Date.now() });
    clock(2);
    if (prior) removeShow(id);
    const removed = read().total;
    expect.soft(removed.starts14.excluded).toBe(prior ? 1 : 0);
    expect(removed.feedback.adds14).toBe(0);
    clock(3);
    archiveView();
    clock(4);
    library(3);
    recordReaction(id, { kind: "added", at: Date.now() });
    clock(5);
    changeEpisode(1, true);
    clock(6);
    changeEpisode(2, true);
    const report = read();
    const hits = prior ? 0 : 1;
    expect(report.total).toMatchObject({
      starts14: { excluded: 1 - hits, hits, eligible: hits },
      continuation30: { eligible: hits, hits },
      feedback: { adds14: 1, completions30: 0, earlyDrops14: 0, positive30: 0, dismissals14: hits },
    });
    expect(report.archive.total.titles).toBe(0);
  },
);

it.each(["repeat", "archive"])(
  "uses an older %s receipt as evidence of removal without backfilling the first view",
  (section) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    expose();
    const db = getDatabase().$client;
    db.exec("DELETE FROM kv WHERE key GLOB 'discover/follow/*'");
    clock(1);
    if (section === "repeat") expose();
    else archiveView();
    const at = start + 2 * day;
    db.prepare("UPDATE kv SET value=? WHERE key GLOB 'discover/follow/*'").run(
      JSON.stringify({ seen: start + day, completed: [{ at, revision: at, count: 1 }] }),
    );
    clock(4);
    library(2);
    clock(5);
    changeEpisode(1, true);
    clock(6);
    changeEpisode(2, true);
    expect(read().total).toMatchObject({
      starts14: { excluded: 1, eligible: 0, hits: 0 },
      continuation30: { eligible: 0 },
      feedback: { tracked: 0, completions30: 0 },
    });
  },
);

it.each([14, 30])(
  "keeps replaced membership evidence only within its corrected %i-day deadline",
  (days) => {
    const db = getDatabase();
    const issue = registerIssue(db, [pick], "local");
    if (!issue) throw Error("Missing issue");
    const input = { issue, id: pick.id, position: 1, lead: true, kind: "action" as const };
    recordView(db, input, start + 10);
    clock(1);
    library(2);
    if (days === 30) setSeasonWatched(id, 1, true);
    clock(days, 1);
    if (days === 14) {
      setManualStatus(id, "dropped");
      setManualStatus(id, null);
      clock(days, 2);
      setManualStatus(id, "dropped");
    } else {
      const { vote } = setFinishVote(id, "up", 0);
      setFinishVote(id, null, vote.revision);
    }
    removeShow(id);
    recordView(db, input, start + 1);
    expect(read().total.starts14.excluded).toBe(1);
    recordView(db, input, start);
    expect(read().total.starts14.excluded).toBe(0);
  },
);

it.each([
  ["seasonal", 0],
  ["seasonal", 1],
  ["seasonal", day],
  ["archive", 0],
  ["archive", 1],
  ["archive", day],
] as const)(
  "keeps a later %s view's Clear across a re-add %i ms later after the original vote expires",
  (section, delay) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    expose();
    clock(1);
    library(3);
    recordReaction(id, { kind: "added", at: Date.now() });
    setSeasonWatched(id, 1, true);
    const { vote } = setFinishVote(id, "up", 0);
    clock(2);
    if (section === "archive") archiveView();
    else expose();
    clock(3);
    setFinishVote(id, null, vote.revision);
    removeShow(id);
    clock(3, delay);
    library(3);
    recordReaction(id, { kind: "added", at: Date.now() });
    clock(5);
    changeEpisode(1, true);
    clock(6);
    changeEpisode(2, true);
    const expected = {
      starts14: { eligible: 0, excluded: 1, hits: 0 },
      continuation30: { eligible: 0, hits: 0 },
      feedback: { adds14: 1, positive30: 0, negative30: 0, completions30: 0 },
    };
    expect(read(89).total).toMatchObject(expected);
    clock(90);
    registerIssue(getDatabase(), [pick], "local");
    const result = read(90);
    expect(section === "archive" ? result.archive.total : result.total).toMatchObject(expected);
  },
);

it.each([
  [0, true, 1],
  [1, true, 0],
  [0, false, 0],
] as const)(
  "limits membership from a first observed Clear to day 30 + %i ms with measurement %s",
  (ms, enabled, excluded) => {
    library();
    setSeasonWatched(id, 1, true);
    const { vote } = setFinishVote(id, "down", 0);
    clock(1);
    expose();
    clock(31, ms);
    if (!enabled) vi.stubEnv("DISCOVER_MEASUREMENT", "");
    setFinishVote(id, null, vote.revision);
    removeShow(id);
    expect(read(32).total).toMatchObject({
      starts14: { excluded, hits: 0 },
      feedback: { positive30: 0, negative30: 0 },
    });
  },
);

it.each(["repeat", "archive"])(
  "uses a later %s view's tied re-add without backfilling the first view",
  (section) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    expose();
    getDatabase().$client.exec("DELETE FROM kv WHERE key GLOB 'discover/follow/*'");
    clock(1);
    if (section === "archive") archiveView();
    else expose();
    clock(2);
    library(3);
    recordReaction(id, { kind: "added", at: Date.now() });
    removeShow(id);
    library(3);
    recordReaction(id, { kind: "added", at: Date.now() });
    clock(3);
    changeEpisode(1, true);
    clock(4);
    changeEpisode(2, true);
    expect(read().total).toMatchObject({
      starts14: { excluded: 1, eligible: 0 },
      continuation30: { eligible: 0 },
      feedback: { tracked: 0, adds14: 0 },
    });
  },
);

it("allows a first Add after a tied dismissal even when a vote is cleared in the same millisecond", () => {
  expose();
  clock(1);
  recordReaction(id, { kind: "dismissed", at: Date.now() });
  library(3);
  recordReaction(id, { kind: "added", at: Date.now() });
  setSeasonWatched(id, 1, true);
  const { vote } = setFinishVote(id, "down", 0);
  setFinishVote(id, null, vote.revision);
  setSeasonWatched(id, 1, false);
  clock(2);
  changeEpisode(1, true);
  clock(3);
  changeEpisode(2, true);
  expect(read().total).toMatchObject({
    starts14: { hits: 1, excluded: 0 },
    continuation30: { hits: 1 },
    feedback: { adds14: 1, dismissals14: 1, negative30: 0, completions30: 0 },
  });
});

it("bounds tied re-add proof by the corrected 14-day deadline without shortening voting", () => {
  const db = getDatabase();
  const issue = registerIssue(db, [pick], "local");
  if (!issue) throw Error("Missing issue");
  const input = { issue, id: pick.id, position: 1, lead: true, kind: "action" as const };
  recordView(db, input, start + 10);
  clock(14, 1);
  library();
  recordReaction(id, { kind: "added", at: Date.now() });
  removeShow(id);
  library();
  recordReaction(id, { kind: "added", at: Date.now() });
  clock(30);
  setSeasonWatched(id, 1, true);
  setFinishVote(id, "up", 0);
  recordView(db, input, start + 1);
  expect.soft(read().total).toMatchObject({
    starts14: { excluded: 1, eligible: 0 },
    feedback: { adds14: 1, positive30: 1 },
  });
  recordView(db, input, start);
  expect(read().total).toMatchObject({
    starts14: { excluded: 0, eligible: 1, hits: 0 },
    feedback: { adds14: 0, positive30: 1 },
  });
});

it.each([
  ["seasonal", true, 3],
  ["archive", true, 3],
  ["seasonal", true, 40],
  ["archive", true, 40],
  ["seasonal", false, 3],
  ["archive", false, 3],
] as const)(
  "keeps a %s repeat's re-add decision after expiry (prior Add %s, repeat on day %i)",
  (section, added, repeat) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    expose();
    clock(1);
    if (added) {
      library(2);
      recordReaction(id, { kind: "added", at: Date.now() });
    } else recordReaction(id, { kind: "dismissed", at: Date.now() });
    // A Search Add leaves no Discover Add key after removal.
    clock(2);
    if (added) removeShow(id);
    clock(repeat);
    if (section === "archive") archiveView();
    else expose();
    clock(repeat + 1);
    library(2);
    recordReaction(id, { kind: "added", at: Date.now() });
    clock(repeat + 2);
    changeEpisode(1, true);
    clock(repeat + 3);
    changeEpisode(2, true);
    const hits = added ? 0 : 1;
    const expected = {
      starts14: { eligible: hits, excluded: 1 - hits, hits },
      continuation30: { eligible: hits, hits },
      feedback: { adds14: 1 },
    };
    expect(read(89).total).toMatchObject(expected);
    clock(90);
    registerIssue(getDatabase(), [pick], "local");
    const report = read(90);
    const result = section === "archive" ? report.archive.total : report.total;
    expect(result).toMatchObject(expected);
    expect(result.feedback.dismissals14).toBe(0);
  },
);

it.each([
  [88, 1],
  [89, 0],
])("uses earlier evidence only while retained when a repeat is on day %i", (repeat, excluded) => {
  expose();
  clock(1);
  library();
  recordReaction(id, { kind: "added", at: Date.now() });
  removeShow(id);
  clock(repeat);
  expose();
  // No new publication has pruned storage. The UTC retention limit still applies.
  clock(repeat + 1);
  library();
  recordReaction(id, { kind: "added", at: Date.now() });
  clock(repeat + 2);
  changeEpisode(1, true);
  expect(read(repeat + 31).total.starts14).toMatchObject({ excluded, hits: 1 - excluded });
});

it.each(["added", "dismissed"] as const)(
  "checks prior membership on a seasonal Add after archive opt-out (archive reaction %s)",
  (kind) => {
    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "1");
    archiveView();
    clock(1);
    if (kind === "added") library(2);
    recordReaction(id, { kind, at: Date.now() });
    clock(2);
    if (kind === "added") removeShow(id);
    const db = getDatabase();
    const archive = db.$client.prepare(
      "SELECT value FROM kv WHERE key GLOB 'discover/follow/*/archive/*'",
    );
    const original = archive.get();
    expect(original).toBeDefined();

    vi.stubEnv("DISCOVER_ARCHIVE_MEASUREMENT", "");
    clock(3);
    expose();
    clock(4);
    library(2);
    recordReaction(id, { kind: "added", at: Date.now() });
    clock(5);
    changeEpisode(1, true);
    clock(6);
    changeEpisode(2, true);
    expect(archive.get()).toEqual(original);

    const hits = kind === "added" ? 0 : 1;
    const expected = {
      starts14: { hits, excluded: 1 - hits, eligible: hits },
      continuation30: { hits, eligible: hits },
    };
    expect(read(89).archive.total).toMatchObject(expected);
    clock(90);
    registerIssue(db, [pick], "local");
    expect(archive.get()).toBeUndefined();
    expect(read(90).total).toMatchObject({
      ...expected,
      feedback: { adds14: 1, dismissals14: 0 },
    });
  },
);
