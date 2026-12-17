import { it, beforeEach, afterEach, expect, vi } from "vitest";
import type { PlaybackCheckpoint } from "../../lib/cinema";
import { getDatabase } from "../../db/client";
import { playbackSessions } from "../../db/schema";
import { cinemaSelected, cinemaQueue } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { changeResearch, researchStatus } from "../research/store.server";
import { researchEvent } from "../research/events";
import { getShow } from "../show/library";
import { undoWatchChange } from "../show/watch-undo";
import { changeEpisode } from "../show/tracking";
import { bindChoice } from "./launch.server";
import { currentChoice, openMovie, saveSample } from "./flow.server";
import { listPositions } from "./checkpoint.server";

setupSuiteDatabase("cinema-wired-");
const owner = "owner";
const file = { hash: "a".repeat(40), fileIndex: 0, bytes: 1024 };
function begin() {
  const result = openMovie(owner, bindChoice(owner, cinemaSelected, file), 1024);
  if (!result) throw Error("Missing launch");
  return result;
}
function optIn() {
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    days: 90,
    interactions: true,
    archive: false,
    cinema: true,
  });
}
function events() {
  return getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all()
    .map((row) => researchEvent.parse(JSON.parse(row.value)).payload)
    .filter((e) => e.kind === "cinema");
}
beforeEach(() => {
  vi.stubEnv("CELBOUND_CINEMA", "1");
  getDatabase().$client
    .exec(`INSERT INTO show VALUES(3111,'Sky Courier','Sky Courier','A flight.',NULL,NULL,'Ended','2020-01-01','["Adventure"]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
 INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date) VALUES (31111,3111,1,1,'Departure','2020-01-01'),(31112,3111,1,2,'The Old Hangar','2021-01-01')`);
});
afterEach(() => {
  changeResearch({ action: "delete", revision: researchStatus().revision });
  getDatabase().$client.exec("DELETE FROM show; DELETE FROM kv");
  vi.unstubAllEnvs();
});
it("resumes independently of research, marks only the chosen row and keeps Undo final", () => {
  const { session } = begin();
  const pause: PlaybackCheckpoint = {
    session,
    sequence: 1,
    event: "pause" as const,
    position: 93,
    duration: 100,
    intervals: [[0, 23]],
  };
  expect(saveSample("other", pause)).toBeNull();
  expect(saveSample(owner, pause)?.completion).toBeNull();
  expect(listPositions()).toMatchObject([{ episodeId: 31112, position: 93 }]);
  const play = begin();
  expect(play.progress?.position).toBe(93);
  expect(saveSample(owner, pause)?.progress.position).toBe(93);
  const finish: typeof pause = { ...pause, session: play.session, intervals: [[23, 85]] };
  const result = saveSample(owner, finish);
  expect(result?.completion).toBe("measured");
  expect(saveSample(owner, pause)).toBeNull();
  expect(saveSample(owner, finish)).toEqual(result);
  expect(getShow(cinemaQueue.showId)?.episodes.map((row) => row.source)).toEqual([
    null,
    "measured",
  ]);
  expect(events()).toHaveLength(0);
  const token = result?.receipt?.undoToken;
  if (!token) throw Error("Missing Undo");
  expect(undoWatchChange(token)).toMatchObject({ restored: 1 });
  expect(saveSample(owner, { ...finish, sequence: 2 })).toBeNull();
  expect(getShow(cinemaQueue.showId)?.episodes.map((row) => row.watched)).toEqual([false, false]);
});
it("links only post-opt-in playback with the right consent interval and never reports a seek as time", () => {
  const early = begin();
  optIn();
  const sample = {
    session: early.session,
    sequence: 1,
    event: "seek" as const,
    position: 99,
    duration: 100,
    intervals: [],
  };
  saveSample(owner, sample);
  expect(events()).toHaveLength(0);
  const { session } = begin();
  saveSample(owner, { ...sample, session });
  saveSample(owner, { ...sample, session, sequence: 2, event: "pause", intervals: [[0, 85]] });
  saveSample(owner, { ...sample, session, sequence: 3, event: "resume", intervals: [[0, 85]] });
  expect(events().map((e) => [e.event, e.completion, e.rewatch])).toEqual([
    ["seek", null, false],
    ["pause", "measured", false],
    ["resume", null, false],
  ]);
  changeResearch({ action: "stop", revision: researchStatus().revision });
  optIn();
  saveSample(owner, { ...sample, session, event: "stop", sequence: 4 });
  expect(events()).toHaveLength(3);
  changeResearch({ action: "delete", revision: researchStatus().revision });
  expect(events()).toHaveLength(0);
  expect(getShow(3111)?.episodes[1]?.watched).toBe(true);
});
it("refuses a launch after an intervening manual edit", () => {
  const launch = bindChoice(owner, cinemaSelected, file);
  expect(currentChoice(owner, launch)).toBe(true);
  expect(currentChoice("another", launch)).toBe(false);
  changeEpisode(cinemaSelected.episodeId, true, 3111);
  expect(currentChoice(owner, launch)).toBe(false);
  expect(openMovie(owner, launch, 1024)).toBeNull();
});

it("does not persist abandoned launches or reattach consent deleted before first play", () => {
  optIn();
  begin();
  const { session } = begin();
  expect(events()).toEqual([]);
  expect(listPositions()).toEqual([]);
  expect(getDatabase().select().from(playbackSessions).all()).toEqual([]);
  changeResearch({ action: "delete", revision: researchStatus().revision });
  optIn();
  expect(
    saveSample(owner, { session, sequence: 1, event: "start", duration: 100, position: 0 }),
  ).not.toBeNull();
  expect(getDatabase().select().from(playbackSessions).get()?.consent).toBeNull();
  expect(events()).toEqual([]);
});

it("keeps a pending opening valid when another episode prunes an expired writer", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const first = begin();
    const sample = {
      session: first.session,
      sequence: 1,
      event: "start" as const,
      position: 1,
      duration: 100,
    };
    expect(saveSample(owner, sample)).not.toBeNull();
    vi.advanceTimersByTime(12 * 3600000 - 1);
    const delayed = begin();
    vi.advanceTimersByTime(1);
    const other = openMovie(
      owner,
      bindChoice(owner, { ...cinemaQueue, intent: "episode" }, file),
      1024,
    );
    if (!other) throw Error("Missing second episode");
    expect(saveSample(owner, { ...sample, session: other.session })).not.toBeNull();
    expect(saveSample(owner, { ...sample, session: delayed.session })).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
