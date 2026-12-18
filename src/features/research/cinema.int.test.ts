import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { recordCinema } from "./cinema.server";
import { researchEvent } from "./events";
import { changeResearch, interval, researchStatus } from "./store.server";

setupSuiteDatabase("cinema-research-");
const sample = { event: "pause", position: 5, duration: 20 } as const;
const details = { mode: "ranges", rewatch: false } as const;
function start(cinema?: boolean) {
  return changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive: true,
    interactions: true,
    providers: true,
    days: 90,
    cinema,
  });
}
function saved() {
  return getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all()
    .map(({ value }) => researchEvent.parse(JSON.parse(value)));
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("CELBOUND_CINEMA", "1");
});
afterEach(() => {
  changeResearch({ action: "delete", revision: researchStatus().revision });
  vi.useRealTimers();
});

it("keeps existing media consent separate and refuses a disabled Cinema scope", () => {
  vi.stubEnv("CELBOUND_CINEMA", "");
  expect(() => start(true)).toThrow(/Cinema/);
  start();
  vi.stubEnv("CELBOUND_CINEMA", "1");
  expect(interval("cinema")).toBeNull();
  recordCinema(interval("interactions"), cinemaSelected, sample, details);
  expect(researchStatus()).toMatchObject({ count: 0, gaps: 0 });
});

it("never accepts launches before enrollment, across stop and restart, or after expiry", () => {
  const before = interval("cinema");
  const first = start(true);
  expect(first.cinema).toBe(true);
  const period = interval("cinema");
  expect(period).toBeTruthy();
  recordCinema(before, cinemaSelected, sample, details);
  recordCinema(period, cinemaSelected, sample, details);
  changeResearch({ action: "stop", revision: first.revision });
  recordCinema(period, cinemaSelected, sample, details);
  start(true);
  recordCinema(period, cinemaSelected, sample, details);
  const second = interval("cinema");
  vi.setSystemTime(Date.now() + 90 * 86400000);
  recordCinema(second, cinemaSelected, sample, details);
  expect(saved()).toHaveLength(1);
  expect(researchStatus()).toMatchObject({ count: 0, gaps: 0 });
  expect(
    getDatabase().$client.prepare("SELECT 1 FROM kv WHERE key GLOB 'research/cinema/*'").get(),
  ).toBeUndefined();
});

it("saves only bounded action details, preserving track choice and distinct evidence", () => {
  start(true);
  const period = interval("cinema");
  const tracks = { audio: "ja", subtitles: "he" };
  const events = ["start", "pause", "resume", "seek", "stall", "tracks", "stop", "end"] as const;
  for (const event of events) {
    const checkpoint = {
      ...sample,
      event,
      position: event === "end" ? sample.duration : sample.position,
      session: "secret",
      intervals: [[0, 5] satisfies [number, number]],
      url: "private",
    };
    recordCinema(period, cinemaSelected, checkpoint, {
      mode: "position",
      rewatch: true,
      ...(event === "tracks" && { tracks }),
      ...(event === "end" && { completion: "estimated" }),
    });
  }
  const periodic = { ...sample, event: "checkpoint" as const };
  recordCinema(period, cinemaSelected, periodic, details);
  recordCinema(period, cinemaSelected, periodic, { ...details, completion: "measured" });
  expect(
    saved().map(
      ({ scope, payload }) => scope === "cinema" && payload.kind === "cinema" && payload.event,
    ),
  ).toEqual([...events, "checkpoint"]);
  expect(saved()[5]?.payload).toEqual({
    kind: "cinema",
    tmdbId: cinemaSelected.showId,
    episodeId: cinemaSelected.episodeId,
    event: "tracks",
    position: 5,
    duration: 20,
    mode: "position",
    rewatch: true,
    tracks,
    completion: null,
  });
  expect(saved()[7]?.payload).toMatchObject({ completion: "estimated" });
  expect(saved()[8]?.payload).toMatchObject({ completion: "measured" });
  expect(JSON.stringify(saved())).not.toMatch(/secret|private|intervals/);
  changeResearch({ action: "delete", revision: researchStatus().revision });
  expect(saved()).toEqual([]);
  expect(
    getDatabase().$client.prepare("SELECT 1 FROM kv WHERE key GLOB 'research/cinema/*'").get(),
  ).toBeUndefined();
  expect(interval("cinema")).toBeNull();
});

it("rejects extra fields, arbitrary languages, impossible times and mismatched scopes", () => {
  start(true);
  recordCinema(interval("cinema"), cinemaSelected, sample, details);
  const [event] = saved();
  expect(researchEvent.safeParse({ ...event, scope: "library" }).success).toBe(false);
  for (const extra of [
    { token: "secret" },
    { duration: 86401 },
    { position: 21 },
    { position: -1 },
    { duration: 0 },
    { completion: "estimated" },
    { event: "tracks", tracks: { audio: "private", subtitles: "off" } },
    { event: "tracks", tracks: { audio: "ja", subtitles: "original" } },
  ]) {
    expect(
      researchEvent.safeParse({ ...event, payload: { ...event?.payload, ...extra } }).success,
    ).toBe(false);
  }
});

it("rechecks installation availability and the exact grant on every action", () => {
  start(true);
  const grant = interval("cinema");
  if (!grant) throw Error("Missing Cinema grant");
  const db = getDatabase().$client;
  vi.stubEnv("CELBOUND_CINEMA", "");
  recordCinema(grant, cinemaSelected, sample, details);
  vi.stubEnv("CELBOUND_CINEMA", "1");
  db.prepare("UPDATE kv SET value='invalid' WHERE key=?").run("research/cinema/" + grant);
  recordCinema(grant, cinemaSelected, sample, details);
  expect(saved()).toHaveLength(0);
  expect(interval("cinema")).toBeNull();
});
