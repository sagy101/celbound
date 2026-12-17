import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { getDatabase } from "../../db/client";
import type { Completion, LaunchTarget } from "../../lib/cinema";
import { cinemaQueue, cinemaSelected } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { observations } from "../discover/library-taste";
import { changeResearch, researchStatus } from "../research/store.server";
import { readHomeFeed } from "../up-next/read-feed";
import { watchFromHome } from "../up-next/watch-from-home";
import { requireShow } from "./library";
import { completePlayback, playbackTarget } from "./playback-tracking";
import { changeEpisode, setManualStatus } from "./tracking";
import { watchProvenance } from "./watch-provenance";
import { undoWatchChange } from "./watch-undo";

const data = setupSuiteDatabase("playback-tracking-");
const { showId, episodeId } = cinemaQueue;
const show = () => requireShow(showId);
const next = () => readHomeFeed("2026-01-01", null).queue[0];
function finish(target: LaunchTarget, origin: Completion = "measured") {
  return getDatabase().transaction(() => completePlayback(target, origin), {
    behavior: "immediate",
  });
}

beforeEach(() => {
  getDatabase().$client.exec(`
    DELETE FROM show;
    DELETE FROM kv;
    INSERT INTO show VALUES
      (3111,'Sky','Sky','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
    VALUES (31111,3111,1,1,'First','2020-01-01'), (31112,3111,1,2,'Second','2020-01-02'),
           (31113,3111,1,3,'Last','2020-01-03');
    INSERT INTO watch_state VALUES (31113,1,'2020-01-03','import');
  `);
});

it.each(["measured", "estimated"] as const)(
  "marks only the exact guide replay target as %s, with no second receipt",
  (origin) => {
    expect(playbackTarget(cinemaQueue)).toEqual(cinemaQueue);
    expect(playbackTarget({ ...cinemaSelected, intent: "queue" })).toBeNull();
    expect(playbackTarget(cinemaSelected)).toEqual(cinemaSelected);
    const receipt = finish(cinemaSelected, origin);
    expect(receipt.undoToken).toEqual(expect.any(String));
    expect(receipt.milestone).toBeNull();
    expect(next()?.current.id).toBe(String(episodeId));
    expect(show().episodes.map((e) => e.source)).toEqual([null, origin, "import"]);
    const replay = playbackTarget(cinemaSelected);
    if (!replay) throw Error("Expected a replay");
    const before = show();
    expect(finish(replay)).toEqual({ undoToken: null, milestone: null });
    expect(show()).toEqual(before);
    expect(researchStatus().count).toBe(0);
    expect(watchProvenance().singles.size).toBe(0);
    expect(finish(cinemaQueue).milestone).toBe("completed");
    expect(observations([show()], [], new Map(), watchProvenance()).events).toEqual([]);
  },
);

it("rejects a changed queue gap but accepts the still-valid explicit selection", () => {
  changeEpisode(episodeId, true);
  const queued = { ...cinemaSelected, intent: "queue" } as const;
  expect(playbackTarget(queued)).toEqual(queued);
  changeEpisode(episodeId, false);
  expect(() => finish(queued)).toThrow(/changed/i);
  expect(finish(cinemaSelected).undoToken).toEqual(expect.any(String));
});

it("invalidates old playback and manual queue callbacks after Undo", () => {
  const card = next();
  if (!card) throw Error("Expected a queue card");
  const before = show();
  const { undoToken } = finish(cinemaQueue);
  if (!undoToken) throw Error("Expected an Undo receipt");
  expect(undoWatchChange(undoToken, showId)).toEqual({ restored: 1, skipped: 0 });
  expect(show()).toEqual(before);
  expect(() => finish(cinemaQueue)).toThrow(/changed/i);
  expect(watchFromHome({ episodeId, expected: card.expected })).toEqual({ conflict: true });
  const fresh = playbackTarget(cinemaQueue);
  if (!fresh) throw Error("Expected a fresh launch");
  expect(finish(fresh).undoToken).toEqual(expect.any(String));
});

it("preserves a newer correction and restores automatic origin when that correction is undone", () => {
  const first = finish(cinemaSelected, "estimated");
  const correction = changeEpisode(cinemaSelected.episodeId, false);
  if (!first.undoToken || !correction.undoToken) throw Error("Missing receipt");
  expect(undoWatchChange(first.undoToken)).toEqual({ restored: 0, skipped: 1 });
  expect(() => finish(cinemaSelected)).toThrow(/changed/i);
  expect(undoWatchChange(correction.undoToken)).toEqual({ restored: 1, skipped: 0 });
  expect(show().episodes[1]).toMatchObject({ watched: true, source: "estimated" });
});

it.each(["paused", "dropped"] as const)(
  "invalidates playback after the show was %s even if resumed",
  (status) => {
    setManualStatus(showId, status);
    expect(playbackTarget(cinemaSelected)).toBeNull();
    setManualStatus(showId, null);
    expect(() => finish(cinemaSelected)).toThrow(/changed/i);
  },
);

it.each([
  "UPDATE episode SET active=0 WHERE tmdb_id=31112",
  "UPDATE episode SET episode_number=2 WHERE tmdb_id=31113",
  "UPDATE episode SET season_number=2 WHERE tmdb_id=31112",
  "UPDATE episode SET episode_number=4 WHERE tmdb_id=31112",
  "UPDATE episode SET air_date='2999-02-02' WHERE tmdb_id=31112",
  "UPDATE episode SET air_date=NULL WHERE tmdb_id=31112",
  "UPDATE show SET added_at='2026-01-01'",
  "DELETE FROM show",
])("rejects stale identity or availability after %s", (sql) => {
  getDatabase().$client.exec(sql);
  expect(playbackTarget(cinemaSelected)).toBeNull();
  expect(() => finish(cinemaSelected)).toThrow(/changed/i);
});

it("rolls back activity, marks, provenance and Undo on a failed checkpoint commit", () => {
  const before = show();
  const db = getDatabase();
  expect(() =>
    db.transaction(
      () => {
        completePlayback(cinemaSelected, "measured");
        throw Error("Interrupted");
      },
      { behavior: "immediate" },
    ),
  ).toThrow("Interrupted");
  expect(show()).toEqual(before);
  expect(db.$client.prepare("SELECT key FROM kv WHERE key GLOB 'watch.*'").all()).toEqual([]);
});

it("exports only the actual tap under legacy library consent", () => {
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive: false,
    interactions: false,
    days: 90,
  });
  changeEpisode(episodeId, true);
  finish(cinemaSelected);
  const parent = mkdtempSync(join(tmpdir(), "playback-export-"));
  const output = join(parent, "out");
  try {
    const result = spawnSync(process.execPath, ["scripts/research.ts", "export", data, output], {
      timeout: 8000,
      encoding: "utf8",
      env: {},
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ exported: 1 });
    expect(JSON.parse(readFileSync(join(output, "events.jsonl"), "utf8"))).toMatchObject({
      payload: { kind: "tracking", gesture: "single", changes: [{ episodeId }] },
    });
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

it("keeps older receipts usable and restores the original imported decision on Undo", () => {
  const db = getDatabase();
  db.$client.exec("INSERT INTO watch_state VALUES (31112,0,'2020-01-02','crunchyroll')");
  const before = show();
  const launch = playbackTarget(cinemaSelected);
  if (!launch) throw Error("Expected a valid launch");
  const { undoToken } = finish(launch);
  if (!undoToken) throw Error("Expected an Undo receipt");
  // The legacy local-decision discriminator and receipt reader are unchanged.
  expect(
    db.$client.prepare("SELECT source, watched FROM watch_state WHERE episode_id=31112").get(),
  ).toEqual({ source: "manual", watched: 1 });
  expect(undoWatchChange(undoToken)).toEqual({ restored: 1, skipped: 0 });
  expect(show()).toEqual(before);
});

it("rejects a delayed callback and Undo after removal and re-add with identical episode IDs", () => {
  const { undoToken } = finish(cinemaQueue);
  if (!undoToken) throw Error("Expected an Undo receipt");
  const db = getDatabase();
  db.$client.exec(`
    DELETE FROM show;
    INSERT INTO show VALUES
      (3111,'Sky','Sky','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,'2021-01-01','2021-01-01','2021-01-01');
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
    VALUES (31111,3111,1,1,'First','2020-01-01'), (31112,3111,1,2,'Second','2020-01-02');
  `);
  changeEpisode(episodeId, true);
  expect(undoWatchChange(undoToken)).toEqual({ restored: 0, skipped: 1 });
  expect(() => finish(cinemaSelected)).toThrow(/changed/i);
  expect(show().episodes.map((e) => e.source)).toEqual(["manual", null]);
});
