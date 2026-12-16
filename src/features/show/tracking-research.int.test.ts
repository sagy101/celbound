import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { episodes, kv, shows, watchStates } from "../../db/schema";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { changeResearch, interval, researchStatus } from "../research/store.server";
import { researchEvent } from "../research/events";
import {
  markRange,
  markUpTo,
  setEpisodeWatched,
  setManualStatus,
  setSeasonWatched,
} from "./tracking";
import { undoWatchChange } from "./watch-undo";

setupSuiteDatabase("tracking-research-");
const now = Date.parse("2026-02-10T15:00:00Z");
const addedAt = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  const db = getDatabase();
  db.insert(shows)
    .values({
      tmdbId: 1,
      name: "Fiction",
      originalName: "Fiction",
      overview: "",
      tmdbStatus: "Ended",
      genres: [],
      networks: [],
      addedAt,
      refreshedAt: addedAt,
      lastActivityAt: addedAt,
    })
    .run();
  for (const id of [1, 2, 3, 4, 5]) {
    db.insert(episodes)
      .values({
        tmdbId: id,
        showId: 1,
        seasonNumber: id === 4 ? 0 : 1,
        episodeNumber: id,
        active: id !== 5,
        airDate: id === 3 ? "2026-02-11" : "2026-02-01",
        name: "Fiction",
        runtime: id === 1 ? 23 : null,
      })
      .run();
  }
});
afterEach(() => {
  vi.useRealTimers();
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});
function enable() {
  return changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive: false,
    interactions: false,
    days: 90,
  });
}
function history() {
  const rows = getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all();
  return rows.flatMap(({ value }) => {
    const event = researchEvent.parse(JSON.parse(value));
    if (event.payload.kind !== "tracking") return [];
    expect(event.scope).toBe("library");
    return [event.payload];
  });
}
function token(receipt: string | null) {
  if (!receipt) throw Error("Expected Undo");
  return receipt;
}

it("captures initial opportunity, counts and the real time of same-clock corrections", () => {
  enable();
  setEpisodeWatched(1, true);
  setEpisodeWatched(1, true);
  const change = token(setEpisodeWatched(1, false));
  undoWatchChange(change);
  undoWatchChange(change);
  const events = history();
  expect(events.map((e) => e.gesture)).toEqual(["single", "single", "undo"]);
  const [first, correction, restored] = events;
  expect(first).toMatchObject({
    tmdbId: 1,
    addedAt,
    actionAt: now,
    priorWatches: 0,
    watched: 1,
    regular: 3,
    aired: 2,
    backlog: 1,
    ended: true,
    changes: [
      {
        episodeId: 1,
        active: true,
        seasonNumber: 1,
        episodeNumber: 1,
        airDate: "2026-02-01",
        runtime: 23,
        before: null,
        after: { watched: true, source: "manual", revision: new Date(now).toISOString() },
      },
    ],
    seasons: [
      {
        seasonNumber: 1,
        regular: 3,
        aired: 2,
        knownRuntime: 1,
        knownDates: 3,
        watched: 1,
        latestAirDate: "2026-02-01",
      },
    ],
  });
  expect(correction).toMatchObject({
    actionAt: now,
    priorWatches: 1,
    watched: 0,
    backlog: 2,
    changes: [
      {
        before: first?.changes[0]?.after,
        after: { watched: false, revision: new Date(now + 1).toISOString() },
      },
    ],
  });
  expect(restored).toMatchObject({
    priorWatches: 0,
    watched: 1,
    changes: [{ before: correction?.changes[0]?.after, after: first?.changes[0]?.after }],
  });
  expect(restored?.seasons[0]?.episodeSetHash).toEqual(first?.seasons[0]?.episodeSetHash);
});

it("distinguishes initial, through and single-row season marks and partial Undo", () => {
  enable();
  markRange(1, { kind: "episode", seasonNumber: 1, episodeNumber: 1 });
  const batch = token(markUpTo(1, 1, 3));
  setEpisodeWatched(2, false);
  getDatabase().$client.exec("UPDATE episode SET active=0 WHERE tmdb_id=3");
  expect(undoWatchChange(batch)).toEqual({ restored: 1, skipped: 1 });
  setSeasonWatched(1, 1, true);
  const events = history();
  expect(
    events.map((e) => [e.gesture, e.priorWatches, e.watched, e.changes.map((c) => c.episodeId)]),
  ).toEqual([
    ["initialize", 0, 1, [1]],
    ["through", 1, 3, [2, 3]],
    ["single", 3, 2, [2]],
    ["undo", 1, 1, [3]],
    ["season", 1, 2, [2]],
  ]);
  expect(events[3]?.changes[0]).toMatchObject({
    active: false,
    before: events[1]?.changes[1]?.after,
    after: null,
  });
  expect(events[3]?.seasons[0]?.episodeSetHash).not.toBe(events[1]?.seasons[0]?.episodeSetHash);
});

it("preserves import provenance, unknown availability and actual status transitions", () => {
  const db = getDatabase();
  db.insert(watchStates)
    .values({ episodeId: 1, source: "import", watched: true, changedAt: addedAt })
    .run();
  db.$client.exec("UPDATE episode SET air_date=NULL WHERE tmdb_id=2");
  enable();
  setEpisodeWatched(4, true);
  const cleared = token(setEpisodeWatched(1, false));
  undoWatchChange(cleared);
  for (const status of ["paused", "paused", null, "dropped", null] as const)
    setManualStatus(1, status);
  const events = history();
  expect(events[0]).toMatchObject({
    priorWatches: 1,
    watched: 1,
    regular: 3,
    changes: [{ seasonNumber: 0 }],
  });
  expect(events[2]?.changes[0]?.after).toEqual({
    watched: true,
    source: "import",
    revision: addedAt,
  });
  expect(
    events.filter((e) => e.gesture === "status").map((e) => [e.priorStatus, e.currentStatus]),
  ).toEqual([
    [null, "paused"],
    ["paused", null],
    [null, "dropped"],
    ["dropped", null],
  ]);
  expect(events.at(-1)).toMatchObject({
    changes: [],
    watched: 1,
    aired: 1,
    backlog: 0,
    seasons: [{ knownDates: 2 }],
  });
});

it("ignores old opt-ins, rejected and rolled-back changes and a late initial range after renewal", () => {
  setEpisodeWatched(1, true);
  const start = enable();
  const expected = interval("library");
  expect(expected).toBeTruthy();
  expect(() => setEpisodeWatched(2, true, 99)).toThrow();
  expect(() =>
    getDatabase().transaction(() => {
      setEpisodeWatched(2, true);
      throw Error("aborted");
    }),
  ).toThrow("aborted");
  changeResearch({ action: "stop", revision: start.revision });
  enable();
  markRange(1, { kind: "aired" }, false, expected);
  expect(history()).toEqual([]);
  setEpisodeWatched(2, false);
  expect(history()).toMatchObject([{ priorWatches: 2, watched: 1 }]);
});

it("retains a successful Watch when the research write fails and records a gap", () => {
  enable();
  const db = getDatabase();
  db.$client.exec(`CREATE TEMP TRIGGER fail_record BEFORE INSERT ON kv
    WHEN NEW.key GLOB 'research/event/*' BEGIN SELECT RAISE(ABORT,'write failed'); END`);
  try {
    expect(setEpisodeWatched(1, true)).toBeTruthy();
    expect(db.select().from(watchStates).get()?.watched).toBe(true);
    expect(history()).toEqual([]);
    expect(researchStatus().gaps).toBe(1);
  } finally {
    db.$client.exec("DROP TRIGGER fail_record");
  }
});
