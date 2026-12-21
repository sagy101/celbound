import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { kv, shows, watchStates } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
import { listLibraryCards } from "./library-views";
import { changeSpine } from "./spine";
import { changeEpisode, setManualStatus, setSeasonWatched } from "./tracking";
import { removeShow } from "./server";
import { readUndoRevision } from "./undo-revision";
import { undoWatchChange } from "./watch-undo";
import { watchProvenance } from "./watch-provenance";

const dir = mkdtempSync(join(tmpdir(), "tracktv-spine-"));
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
});
beforeEach(() => {
  vi.setSystemTime(new Date("2026-01-05T18:00:00Z"));
  getDatabase().$client.exec(`
    DELETE FROM show;
    DELETE FROM kv;
    INSERT INTO show VALUES
      (1,'One','One','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,'2020','2020','2020'),
      (2,'Two','Two','',NULL,NULL,'Returning Series',NULL,'[]','[]','paused','2020','2020','2020');
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date,active)
    VALUES (90,1,1,1,'First gap','2026-01-05',1),
           (31,1,1,2,'Recently watched','2026-01-01',1),
           (32,1,1,3,'Earlier mark','2026-01-01',1),
           (33,1,2,1,'Imported','2026-01-02',1),
           (11,1,2,2,'Second gap','2026-01-02',1),
           (12,1,0,1,'Special','2025-01-01',1),
           (13,1,1,4,'Tomorrow','2026-01-06',1),
           (14,1,1,5,'No date',NULL,1),
           (15,1,1,6,'Gone','2026-01-01',0),
           (16,2,1,1,'Other','2026-01-01',1);
    INSERT INTO watch_state VALUES
      (31,1,'2026-01-03T01:00:00.002Z','manual'),
      (32,1,'2026-01-03T01:00:00.001Z','manual'),
      (33,1,'2026-01-04T00:00:00Z','import'),
      (11,0,'2026-01-05T12:00:00Z','manual');
  `);
});
afterAll(() => {
  getDatabase().$client.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const spine = () => listLibraryCards().find((card) => card.show.tmdbId === 1)?.spine;
const firstGap = { addedAt: "2020", season: 1, episode: 1, changedAt: null };
function mark(showId: number, id: number, watched: boolean) {
  const card = listLibraryCards().find((entry) => entry.show.tmdbId === showId);
  const target = watched ? card?.spine.watch : card?.spine.unwatch;
  if (target?.id !== id) throw Error("Missing spine action");
  const result = changeSpine(showId, id, watched, {
    ...target.version,
    season: target.season,
    episode: target.episode,
  });
  if ("conflict" in result) throw Error("Unexpected conflict");
  return result;
}
function snapshot() {
  const db = getDatabase();
  return [
    db.select().from(watchStates).all(),
    db.select().from(shows).all(),
    db.select().from(kv).all(),
  ];
}

it("uses story order for gaps, and manual recency before undated imports or episode order", () => {
  expect(spine()).toMatchObject({
    watch: { id: 90, season: 1, episode: 1 },
    unwatch: { id: 31, season: 1, episode: 2 },
  });
  const db = getDatabase().$client;
  db.exec("UPDATE watch_state SET changed_at='2026-01-03' WHERE source='manual'");
  expect(spine()?.unwatch?.id).toBe(32);
  db.exec("UPDATE watch_state SET source='crunchyroll' WHERE source='manual'");
  expect(spine()?.unwatch?.id).toBe(33);
  const previous = db.prepare("SELECT * FROM watch_state WHERE episode_id=33").get();
  const { undoToken } = mark(1, 33, false);
  expect(spine()?.unwatch?.id).toBe(32);
  expect(undoWatchChange(undoToken ?? "", 1)).toEqual({ restored: 1, skipped: 0 });
  expect(spine()?.unwatch?.id).toBe(33);
  expect(db.prepare("SELECT * FROM watch_state WHERE episode_id=33").get()).toEqual(previous);
});

it("marks just one episode, reports completion, preserves overrides and undoes exactly", () => {
  const first = mark(1, 90, true);
  expect(first.milestone).toBeNull();
  expect(watchProvenance().singles.size).toBe(1);
  expect(spine()).toMatchObject({
    watch: { id: 11, season: 2, episode: 2 },
    unwatch: { id: 90, season: 1, episode: 1 },
  });
  const last = mark(1, 11, true);
  expect(last.milestone).toBe("completed");
  expect(spine()?.watch).toBeNull();
  expect(spine()?.unwatch?.id).toBe(11);
  expect(undoWatchChange(last.undoToken ?? "", 1)).toEqual({ restored: 1, skipped: 0 });
  expect(spine()?.watch?.id).toBe(11);
  expect(mark(2, 16, true).milestone).toBeNull();
  expect(listLibraryCards().find((c) => c.show.tmdbId === 2)?.show.status).toBe("paused");
});

it("rejects stale and cross-show targets before writing any state or issuing Undo", () => {
  changeEpisode(90, true, 1);
  const baseline = snapshot();
  for (const id of [90, 12, 13, 14, 15, 16, 999])
    expect(changeSpine(1, id, true, firstGap)).toEqual({ conflict: true });
  expect(changeSpine(1, 31, false, firstGap)).toEqual({ conflict: true });
  expect(changeSpine(2, 90, false, firstGap)).toEqual({ conflict: true });
  expect(snapshot()).toEqual(baseline);
});

it.each(["paused", "dropped"] as const)(
  "rejects delayed spine taps across a %s status change and reactivation",
  (status) => {
    setManualStatus(1, status);
    const inactive = snapshot();
    expect(changeSpine(1, 90, true, firstGap)).toEqual({ conflict: true });
    expect(snapshot()).toEqual(inactive);

    const target = spine()?.watch;
    if (!target) throw Error("Missing spine action");
    const pending = { ...target.version, season: target.season, episode: target.episode };
    setManualStatus(1, null);
    const active = snapshot();
    for (const expected of [firstGap, pending])
      expect(changeSpine(1, 90, true, expected)).toEqual({ conflict: true });
    expect(snapshot()).toEqual(active);

    const { undoToken } = mark(1, 90, true);
    expect(undoWatchChange(undoToken ?? "", 1)).toEqual({ restored: 1, skipped: 0 });
    expect(spine()?.watch?.id).toBe(90);
  },
);

it("keeps a pending spine tap valid when the tracking status is unchanged", () => {
  setManualStatus(1, null);
  expect(changeSpine(1, 90, true, firstGap)).toHaveProperty("undoToken", expect.any(String));
});

it("rechecks eligibility at UTC midnight and after an episode is withdrawn", () => {
  const db = getDatabase().$client;
  db.exec("UPDATE episode SET active=0 WHERE tmdb_id=90");
  expect(changeSpine(1, 90, true, firstGap)).toEqual({ conflict: true });
  expect(spine()?.watch?.id).toBe(11);
  vi.setSystemTime(new Date("2026-01-06T00:00:00Z"));
  expect(
    changeSpine(1, 11, true, {
      addedAt: "2020",
      season: 2,
      episode: 2,
      changedAt: "2026-01-05T12:00:00Z",
    }),
  ).toEqual({ conflict: true });
  expect(spine()?.watch?.id).toBe(13);
  mark(1, 13, true);
  expect(spine()?.watch?.id).toBe(11);
});

it("keeps duplicate episode numbers deterministic for both actions", () => {
  const db = getDatabase().$client;
  db.exec(`
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      VALUES (10,1,1,1,'Alternate','2026-01-03');
  `);
  expect(spine()?.watch?.id).toBe(10);
  db.exec(`
    INSERT INTO watch_state VALUES (90,1,'2026-01-05','manual'),(10,1,'2026-01-05','manual');
  `);
  expect(spine()?.unwatch?.id).toBe(90);
});

it("rolls back activity and history if a save cannot issue an Undo receipt", () => {
  const db = getDatabase().$client;
  const baseline = snapshot();
  db.exec(`CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON kv WHEN new.key LIKE 'watch.undo/%'
    BEGIN SELECT RAISE(ABORT, 'receipt unavailable'); END`);
  try {
    expect(() => mark(1, 90, true)).toThrow(/receipt unavailable/);
    expect(snapshot()).toEqual(baseline);
  } finally {
    db.exec("DROP TRIGGER fail_receipt");
  }
});

it.each([true, false])(
  "rejects a delayed spine edit after a newer correction (watch %s)",
  (watched) => {
    const id = watched ? 90 : 31;
    const expected = {
      addedAt: "2020",
      season: 1,
      episode: watched ? 1 : 2,
      changedAt: watched ? null : "2026-01-03T01:00:00.002Z",
    };
    changeEpisode(id, watched, 1);
    changeEpisode(id, !watched, 1);
    expect((watched ? spine()?.watch : spine()?.unwatch)?.id).toBe(id);
    const before = snapshot();
    expect(changeSpine(1, id, watched, expected)).toEqual({ conflict: true });
    expect(snapshot()).toEqual(before);
  },
);

it.each([
  "UPDATE show SET added_at='2026' WHERE tmdb_id=1",
  "UPDATE episode SET season_number=2 WHERE tmdb_id=90",
  "UPDATE episode SET episode_number=2 WHERE tmdb_id=90",
])("rejects a reused target after %s", (edit) => {
  const expected = { addedAt: "2020", season: 1, episode: 1, changedAt: null };
  getDatabase().$client.exec(edit);
  expect(spine()?.watch?.id).toBe(90);
  const before = snapshot();
  expect(changeSpine(1, 90, true, expected)).toEqual({ conflict: true });
  expect(snapshot()).toEqual(before);
});

it.each(["watch", "unwatch"] as const)(
  "rejects a delayed %s across repeated Undo without changing import history",
  (action) => {
    const watched = action === "watch";
    if (!watched) getDatabase().$client.exec("UPDATE watch_state SET source='import'");
    const original = getDatabase().select().from(watchStates).all();
    const other = listLibraryCards().find((card) => card.show.tmdbId === 2);
    for (let i = 0; i < 2; i++) {
      const target = spine()?.[action];
      if (!target) throw Error("Missing target");
      const { id, season, episode, version } = target;
      expect(id).toBe(watched ? 90 : 33);
      const token = mark(1, id, watched).undoToken;
      expect(undoWatchChange(token ?? "", 1)).toEqual({ restored: 1, skipped: 0 });
      expect(getDatabase().select().from(watchStates).all()).toEqual(original);
      const before = snapshot();
      expect(changeSpine(1, id, watched, { ...version, season, episode })).toEqual({
        conflict: true,
      });
      expect(snapshot()).toEqual(before);
      expect(listLibraryCards().find((card) => card.show.tmdbId === 2)).toEqual(other);
    }
    expect(mark(1, watched ? 90 : 33, watched).undoToken).toBeTruthy();
  },
);

it("rolls back Undo and leaves its receipt usable if the revision cannot be saved", () => {
  const db = getDatabase().$client;
  const token = mark(1, 90, true).undoToken ?? "";
  const before = snapshot();
  db.exec(`CREATE TEMP TRIGGER fail_revision BEFORE INSERT ON kv WHEN new.key LIKE 'watch.restored/%'
    BEGIN SELECT RAISE(ABORT, 'revision unavailable'); END`);
  try {
    expect(() => undoWatchChange(token, 1)).toThrow(/revision unavailable/);
    expect(snapshot()).toEqual(before);
  } finally {
    db.exec("DROP TRIGGER fail_revision");
  }
  expect(undoWatchChange(token, 1)).toEqual({ restored: 1, skipped: 0 });
});

it("advances the show revision for partial Undo, skips stale receipts and clears it on removal", () => {
  const season = setSeasonWatched(1, 1, false);
  const newer = changeEpisode(31, true, 1);
  changeEpisode(31, false, 1);
  expect(readUndoRevision(1)).toBeNull();
  expect(undoWatchChange(season ?? "", 1)).toEqual({ restored: 1, skipped: 1 });
  const revision = readUndoRevision(1);
  expect(revision).toBeTruthy();
  expect(undoWatchChange(newer.undoToken ?? "", 1)).toEqual({ restored: 0, skipped: 1 });
  expect(readUndoRevision(1)).toBe(revision);
  removeShow(1);
  expect(readUndoRevision(1)).toBeNull();
});
