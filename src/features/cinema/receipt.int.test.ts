import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import type { PlaybackCheckpoint } from "../../lib/cinema";
import { cinemaSelected as target } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { changeResearch, researchStatus } from "../research/store.server";
import { requireShow } from "../show/library";
import { completePlayback, playbackTarget } from "../show/playback-tracking";
import { changeEpisode } from "../show/tracking";
import { beginPlayback, checkpoint } from "./checkpoint.server";
import { openMovie, saveSample } from "./flow.server";
import { bindChoice } from "./launch.server";
import { samplesFor, type SavedSample } from "./send-samples";

setupSuiteDatabase("cinema-receipt-");
const owner = "subscriber";
const sample = { event: "stop" as const, position: 93, duration: 100 };
const episode = () => requireShow(target.showId).episodes[0];

beforeEach(() => {
  vi.stubEnv("CELBOUND_CINEMA", "1");
  getDatabase().$client.exec(`
 INSERT INTO show VALUES(3111,'Sky Courier','Sky Courier','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
 INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
 VALUES(31112,3111,1,2,'The Old Hangar','2020-01-01');
 `);
});
afterEach(() => {
  changeResearch({ action: "delete", revision: researchStatus().revision });
  getDatabase().$client.exec("DELETE FROM show; DELETE FROM kv");
  vi.unstubAllEnvs();
});

it.each([85, 93])(
  "returns one receipt after a lost response at %s percent and rejects stale retries after a manual unwatch",
  async (end) => {
    changeResearch({
      action: "start",
      revision: researchStatus().revision,
      days: 90,
      interactions: true,
      archive: false,
      cinema: true,
    });
    const choice = bindChoice(owner, target, { hash: "a".repeat(40), fileIndex: 0, bytes: 1024 });
    const opened = openMovie(owner, choice, 1024);
    if (!opened) throw Error("Missing launch");
    const { session } = opened;
    const committed: SavedSample[] = [];
    const received: SavedSample[] = [];
    const queue = samplesFor(
      session,
      ({ sample }) => {
        const result = saveSample(owner, sample);
        if (result) committed.push(result);
        if (sample.event === "stop" && committed.length === 2)
          return Promise.reject(Error("Receipt lost"));
        return Promise.resolve(result);
      },
      (saved) => received.push(saved),
      (reason) => {
        throw Error(reason);
      },
    );
    await queue.submit({
      ...sample,
      event: "checkpoint",
      intervals: [
        [0, 84.99],
        [0, 80],
      ],
    });
    expect(episode()?.watched).toBe(false);
    expect(researchStatus().count).toBe(0);
    await queue.submit({ ...sample, intervals: [[0, end]] });
    expect(committed).toHaveLength(3);
    expect(committed[1]?.receipt?.undoToken).toBeTruthy();
    expect(committed[2]).toEqual(committed[1]);
    expect(received).toEqual(committed.slice(0, 2));
    expect(episode()).toMatchObject({ watched: true, source: "measured" });
    expect(researchStatus().count).toBe(1);
    changeEpisode(target.episodeId, false, target.showId);
    const afterCorrection = researchStatus().count;
    const stale: PlaybackCheckpoint = { ...sample, session, sequence: 2, intervals: [[0, end]] };
    expect(saveSample(owner, stale)).toBeNull();
    expect(saveSample(owner, { ...stale, sequence: 3 })).toBeNull();
    expect(episode()?.watched).toBe(false);
    expect(researchStatus().count).toBe(afterCorrection);
  },
);

it("requires a confirmed stop after a position-only seek and persists estimated provenance", () => {
  const opened = beginPlayback(target, "b".repeat(64), owner, "position", playbackTarget);
  if (!opened) throw Error("Missing launch");
  const send = (update: PlaybackCheckpoint) =>
    checkpoint(owner, update, playbackTarget, completePlayback);
  const stop = { ...sample, session: opened.session, sequence: 2 };
  expect(send({ ...stop, event: "seek", sequence: 1 })?.completion).toBeNull();
  expect(episode()?.watched).toBe(false);
  const result = send(stop);
  expect(result?.completion).toBe("estimated");
  expect(result?.receipt?.undoToken).toBeTruthy();
  expect(send(stop)).toEqual(result);
  expect(episode()).toMatchObject({ watched: true, source: "estimated" });
  expect(researchStatus().count).toBe(0);
});

it("blocks a second writer between checkpoint validation and the watch decision", () => {
  const opened = beginPlayback(target, "c".repeat(64), owner, "ranges", playbackTarget);
  if (!opened) throw Error("Missing launch");
  const rival = new Database(getDatabase().$client.name, { fileMustExist: true, timeout: 0 });
  try {
    const edit = rival.prepare("UPDATE episode SET active=0 WHERE tmdb_id=?");
    const saved = checkpoint(
      owner,
      { ...sample, session: opened.session, sequence: 1, intervals: [[0, 85]] },
      (input) => {
        const current = playbackTarget(input);
        expect(() => edit.run(target.episodeId)).toThrow(/locked/);
        return current;
      },
      completePlayback,
    );
    expect(saved?.completion).toBe("measured");
    expect(edit.run(target.episodeId).changes).toBe(1);
  } finally {
    rival.close();
  }
});
