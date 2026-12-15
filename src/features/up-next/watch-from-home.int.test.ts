import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { watchStates } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
import { changeEpisode } from "../show/tracking";
import { undoWatchChange } from "../show/watch-undo";
import { readHomeFeed } from "./read-feed";
import { watchFromHome } from "./watch-from-home";

const dir = mkdtempSync(join(tmpdir(), "celbound-queue-"));
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
});
beforeEach(() => {
  getDatabase().$client.exec(`
    DELETE FROM show;
    DELETE FROM kv;
    INSERT INTO show VALUES
      (1,'One','One','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,'2020','2020','2020'),
      (2,'Two','Two','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,'2020','2020','2020');
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
    VALUES (11,1,1,1,'First','2020-01-01'), (12,1,1,2,'Next','2020-01-02'),
           (21,2,1,1,'First','2020-01-01'), (22,2,1,2,'Next','2020-01-02');
    INSERT INTO watch_state VALUES (11,1,'2020-01-01','import'),(21,1,'2020-01-01','import');
  `);
});
afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function card(episodeId: number) {
  const { queue } = readHomeFeed("2026-01-01", null);
  const entry = queue.find(({ current }) => current.id === String(episodeId));
  if (!entry) throw Error("Missing Up Next card");
  return { episodeId, expected: entry.expected };
}

function watchAndUndo() {
  const { undoToken } = changeEpisode(12, true, 1);
  if (!undoToken) throw Error("Missing watch receipt");
  expect(undoWatchChange(undoToken)).toEqual({ restored: 1, skipped: 0 });
}

it.each(["untouched", "imported"])(
  "preserves the %s gap when a delayed Up Next watch follows another device’s Undo",
  (state) => {
    const db = getDatabase();
    if (state === "imported")
      db.insert(watchStates)
        .values({ episodeId: 12, watched: false, source: "import", changedAt: "2020-01-02" })
        .run();
    const marks = () => db.select().from(watchStates).orderBy(watchStates.episodeId).all();
    const before = marks();
    const delayed = card(12);
    expect(delayed.expected).not.toHaveProperty("undoRevision");
    watchAndUndo();
    expect(watchFromHome(delayed)).toEqual({ conflict: true });
    expect(marks()).toEqual(before);
    expect(watchFromHome(card(12))).toHaveProperty("undoToken", expect.any(String));
  },
);

it("distinguishes successive Undos without invalidating another series", () => {
  const other = card(22);
  watchAndUndo();
  const afterFirst = card(12);
  watchAndUndo();
  expect(watchFromHome(afterFirst)).toEqual({ conflict: true });
  expect(watchFromHome(other)).toHaveProperty("undoToken", expect.any(String));
  expect(watchFromHome(card(12))).toHaveProperty("undoToken", expect.any(String));
});
