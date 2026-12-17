import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { cinemaSearchKey } from "./cinema-consent";
import { recordSelection, selectionPeriod } from "./cinema-selection.server";
import { researchEvent } from "./events";
import { changeResearch, interval, record, researchStatus } from "./store.server";

const data = setupSuiteDatabase("cinema-selection-");
const first = {
  filename: "Sky Courier S01E02 720p.mp4",
  bytes: 123456,
  fileIndex: 1,
  hash: "a".repeat(40),
  seeders: 88,
  observedAt: 10,
};
const options = [
  first,
  { ...first, filename: "Sky Courier S01E02 1080p.MKV", hash: "b".repeat(40), reportedSeeders: 9 },
];
const offer = {
  kind: "cinema-selection",
  tmdbId: cinemaSelected.showId,
  episodeId: cinemaSelected.episodeId,
  season: 1,
  episode: 2,
  intent: "episode",
  action: "ready",
  picked: null,
  ready: 2,
  cached: null,
  choices: [
    { rank: 1, container: "mp4", resolution: "720p", reportedSeeders: null },
    { rank: 2, container: "mkv", resolution: "1080p", reportedSeeders: 9 },
  ],
} as const;

beforeEach(() => {
  vi.stubEnv("CELBOUND_CINEMA", "1");
});
afterEach(() => {
  vi.useRealTimers();
  changeResearch({ action: "delete", revision: researchStatus().revision });
});

function enroll(search = true) {
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    archive: false,
    interactions: false,
    days: 90,
    cinema: true,
    ...(search && { cinemaSearch: true }),
  });
  return selectionPeriod();
}

function events() {
  return getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all()
    .map(({ value }) => researchEvent.parse(JSON.parse(value)).payload);
}

it("never uses legacy playback consent, a missing period, or a previous enrollment", () => {
  expect(enroll(false)).toBeNull();
  const playback = interval("cinema");
  expect(playback).toBeTruthy();
  recordSelection(playback, cinemaSelected, options, "ready", null);
  changeResearch({ action: "stop", revision: researchStatus().revision });
  const period = enroll();
  expect(period).toBeTruthy();
  recordSelection(null, cinemaSelected, options, "ready", null);
  record("cinema", () => ({ ...offer, choices: [...offer.choices] }));
  changeResearch({ action: "stop", revision: researchStatus().revision });
  recordSelection(period, cinemaSelected, options, "ready", 1);
  enroll();
  recordSelection(period, cinemaSelected, options, "ready", 2);
  expect(researchStatus()).toMatchObject({ count: 0, gaps: 0 });
});

it("keeps offers and picks anonymous through rollback, expiry and deletion", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const period = enroll();
  const db = getDatabase().$client;
  expect(
    db.transaction(() => {
      recordSelection(period, cinemaSelected, options, "ready", null);
      expect(events()).toEqual([offer]);
      throw Error("abort");
    }),
  ).toThrow("abort");
  expect(researchStatus()).toMatchObject({ count: 0, gaps: 0 });
  recordSelection(period, cinemaSelected, options, "ready", null);
  recordSelection(period, cinemaSelected, options, "ready", 2);
  recordSelection(period, cinemaSelected, [], "preparable", null);
  expect(events()).toEqual([
    offer,
    { ...offer, picked: 2 },
    { ...offer, choices: [], action: "preparable", ready: 0 },
  ]);
  vi.setSystemTime(Date.now() + 90 * 86400000);
  expect(selectionPeriod()).toBeNull();
  recordSelection(period, cinemaSelected, options, "ready", null);
  expect(events()).toHaveLength(3);
  expect(researchStatus()).toMatchObject({ count: 0, gaps: 0 });
  expect(events()).toEqual([]);
  const current = enroll();
  recordSelection(current, cinemaSelected, options, "ready", null);
  expect(events()).toEqual([offer]);
  changeResearch({ action: "delete", revision: researchStatus().revision });
  recordSelection(current, cinemaSelected, options, "ready", 1);
  expect(events()).toEqual([]);
});

it("exports only projected options and refuses both readiness and export if the grant disappears", () => {
  const period = enroll();
  if (!period) throw Error("Missing research consent");
  recordSelection(period, cinemaSelected, options, "preparable", 2);
  const parent = mkdtempSync(join(tmpdir(), "private-selection-"));
  onTestFinished(() => {
    rmSync(parent, { recursive: true, force: true });
  });
  const out = join(parent, "out");
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["scripts/research.ts", ...args], {
      encoding: "utf8",
      env: {},
      timeout: 8000,
    });
  const summary = run("readiness", data);
  expect(summary.status, summary.stderr).toBe(0);
  expect(summary.stdout).not.toMatch(/episodeId|choices|reportedSeeders|picked/);
  const result = run("export", data, out);
  expect(result.status, result.stderr).toBe(0);
  const event = researchEvent.parse(JSON.parse(readFileSync(join(out, "events.jsonl"), "utf8")));
  expect(event.payload).toEqual({ ...offer, action: "preparable", ready: 0, picked: 2 });
  getDatabase().$client.prepare("DELETE FROM kv WHERE key=?").run(cinemaSearchKey(period));
  recordSelection(period, cinemaSelected, options, "preparable", null);
  expect(researchStatus()).toMatchObject({ count: 1, gaps: 0 });
  expect(selectionPeriod()).toBeNull();
  const denied = join(parent, "denied");
  expect(run("readiness", data).status).toBe(1);
  expect(run("export", data, denied).status).toBe(1);
  expect(existsSync(denied)).toBe(false);
});
