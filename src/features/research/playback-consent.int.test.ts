import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDatabase } from "../../db/client";
import { playbackProgress, playbackSessions, watchStates } from "../../db/schema";
import type { LaunchTarget } from "../../lib/cinema";
import { cinemaQueue, cinemaSelected } from "../../tests/cinema-fixture";
import { bindingPath } from "./binding";
import { changeResearch, interval, researchStatus, sweepResearch } from "./store.server";

let dir: string;
let db: ReturnType<typeof openDatabase>;
const cut = "a".repeat(64);
const progress = {
  episodeId: cinemaSelected.episodeId,
  addedAt: cinemaSelected.addedAt,
  cut,
  position: 20,
  duration: 100,
  intervals: [[0, 20] satisfies [number, number]],
  mode: "ranges",
  revision: 1,
  consumed: false,
} satisfies typeof playbackProgress.$inferInsert;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("CELBOUND_CINEMA", "1");
  dir = mkdtempSync(join(tmpdir(), "playback-consent-"));
  db = openDatabase(dir);
  db.$client
    .exec(`INSERT INTO show VALUES(3111,'Sky Courier','Sky Courier','A flight.',NULL,NULL,'Ended','2020-01-01','[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
  INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
    VALUES (31111,3111,1,1,'Departure','2020-01-01'),(31112,3111,1,2,'Hangar','2021-01-01');
  INSERT INTO watch_state(episode_id,watched,source,changed_at) VALUES(31111,1,'manual','2021-01-02')`);
  db.insert(playbackProgress).values(progress).run();
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
function enroll(target: LaunchTarget, days: 90 | 180 = 90) {
  changeResearch(
    {
      action: "start",
      revision: researchStatus(db).revision,
      days,
      cinema: true,
      archive: false,
      interactions: false,
    },
    db,
  );
  const consent = interval("cinema", db);
  if (!consent) throw Error("Missing Cinema consent");
  db.insert(playbackSessions)
    .values({
      episodeId: target.episodeId,
      session: String(target.episodeId),
      owner: "viewer",
      expiresAt: Date.now() + 60000,
      target,
      cut,
      mode: "ranges",
      consent,
      sequence: 1,
      closed: false,
    })
    .run();
  return consent;
}
function sessions() {
  return db
    .select({ episode: playbackSessions.episodeId, consent: playbackSessions.consent })
    .from(playbackSessions)
    .orderBy(playbackSessions.episodeId)
    .all();
}

it.each(["delete", "expiry", "restore", "missing control", "invalid grant"] as const)(
  "detaches research from playback on %s while preserving the session, resume and watch history",
  async (action) => {
    enroll(cinemaSelected);
    const original = db.select().from(playbackSessions).get();
    const history = db.select().from(watchStates).all();
    vi.stubEnv("CELBOUND_CINEMA", "");
    if (action === "delete") changeResearch({ action: "delete", revision: 1 }, db);
    else {
      if (action === "expiry") vi.setSystemTime(Date.now() + 90 * 86400000);
      if (action === "restore") {
        const backup = join(dir, "old");
        await db.$client.backup(backup);
        changeResearch({ action: "delete", revision: 1 }, db);
        db.$client.close();
        copyFileSync(backup, join(dir, "tracktv.sqlite"));
        db = openDatabase(dir);
      }
      if (action === "missing control") {
        db.$client.exec("DELETE FROM kv WHERE key='research/control'");
        rmSync(bindingPath(dir));
      }
      if (action === "invalid grant")
        db.$client.exec("UPDATE kv SET value='0' WHERE key GLOB 'research/cinema/*'");
      sweepResearch(db);
    }
    expect(db.select().from(playbackSessions).get()).toEqual({ ...original, consent: null });
    expect(db.select().from(playbackProgress).get()).toMatchObject(progress);
    expect(db.select().from(watchStates).all()).toEqual(history);
  },
);

it("retains the newer grant when an older research period expires", () => {
  enroll(cinemaQueue);
  changeResearch({ action: "stop", revision: 1 }, db);
  const newer = enroll(cinemaSelected, 180);
  vi.setSystemTime(Date.now() + 90 * 86400000);
  sweepResearch(db);
  expect(sessions()).toEqual([
    { episode: cinemaQueue.episodeId, consent: null },
    { episode: cinemaSelected.episodeId, consent: newer },
  ]);
});

it("still sweeps and erases a pre-Cinema database", () => {
  db.$client.exec("DROP TABLE playback_session; DROP TABLE playback_progress");
  changeResearch(
    { action: "start", revision: 0, days: 90, archive: false, interactions: false },
    db,
  );
  sweepResearch(db);
  expect(changeResearch({ action: "delete", revision: 1 }, db).active).toBe(false);
});
