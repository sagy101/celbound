import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import type { SearchDiagnostics } from "../../domain/playback/diagnostics";
import { discoverEpisode } from "../../integrations/torrentio/client";
import { cinemaQueue, cinemaSelected } from "../../tests/cinema-fixture";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { researchEvent } from "../research/events";
import { changeResearch, researchStatus } from "../research/store.server";
import { search } from "./flow.server";
import { signedChoice } from "./launch.server";

vi.mock("../../integrations/torrentio/client", () => ({ discoverEpisode: vi.fn() }));
setupSuiteDatabase("cinema-search-flow-");

const lookup = vi.mocked(discoverEpisode);
const owner = "fixture-owner";
const signal = new AbortController().signal;
const file = {
  hash: "a".repeat(40),
  fileIndex: 2,
  filename: "Sky.Courier.S01E02.1080p.webm",
  bytes: 1234,
  observedAt: null,
  seeders: null,
};
const sample = { rank: 1, reason: "accepted", resolution: "1080p", container: "webm" } as const;

function enroll(cinemaSearch = true) {
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    days: 90,
    interactions: false,
    archive: false,
    cinema: true,
    cinemaSearch,
  });
}

function events() {
  return getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*'",
    )
    .all()
    .map(({ value }) => researchEvent.parse(JSON.parse(value)).payload);
}

beforeEach(() => {
  vi.stubEnv("CELBOUND_CINEMA", "1");
  getDatabase().$client.exec(`
    INSERT INTO show VALUES(3111,'Sky Courier','Sky Courier','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,'2020-01-01','2020-01-01','2020-01-01');
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
    VALUES(31111,3111,1,1,'Departure','2020-01-01'),(31112,3111,1,2,'The Old Hangar','2020-01-08');
  `);
});

afterEach(() => {
  lookup.mockReset();
  getDatabase().$client.exec("DROP TRIGGER IF EXISTS reject_search");
  changeResearch({ action: "delete", revision: researchStatus().revision });
  getDatabase().$client.exec("DELETE FROM show; DELETE FROM kv");
});

it("skips discovery and observations for stale requests", async () => {
  enroll();
  const stale = { ...cinemaSelected, addedAt: "2019-01-01" };
  expect(await search(owner, stale, signal)).toEqual({ status: "stale" });
  expect(lookup).not.toHaveBeenCalled();
  expect(events()).toEqual([]);
});

it.each(["off", "playback only"])(
  "skips collection when starting with %s, even if opted in later",
  async (mode) => {
    if (mode === "playback only") enroll(false);
    lookup.mockImplementationOnce(() => {
      changeResearch({ action: "delete", revision: researchStatus().revision });
      enroll();
      return Promise.resolve({ status: "empty" });
    });
    expect(await search(owner, cinemaSelected, signal)).toEqual({ status: "empty" });
    expect(lookup).toHaveBeenCalledWith(cinemaSelected, signal);
    expect(events()).toEqual([]);
  },
);

it("keeps only diagnostic categories while returning the signed file unchanged", async () => {
  enroll();
  const diagnostics = { total: 1, accepted: 1, candidates: [{ ...sample, ...file }], ...file };
  lookup.mockImplementationOnce((_target, _signal, observe) => {
    observe?.(diagnostics);
    return Promise.resolve({ status: "matches", candidates: [file] });
  });
  const result = await search(owner, cinemaSelected, signal);
  if (result.status !== "matches" || !result.files[0]) throw Error("Expected a match");
  const { choice } = result.files[0];
  expect(signedChoice(owner, choice)).toBe(true);
  expect(result).toEqual({
    status: "matches",
    title: "Sky Courier · The Old Hangar",
    files: [{ candidate: file, choice }],
  });
  expect(events()).toEqual([
    {
      kind: "cinema-search",
      tmdbId: 3111,
      episodeId: 31112,
      season: 1,
      episode: 2,
      intent: "episode",
      outcome: "matches",
      total: 1,
      accepted: 1,
      candidates: [sample],
    },
  ]);
});

it("keeps rejection counts when a queue search returns no eligible files", async () => {
  getDatabase().$client.exec("INSERT INTO watch_state VALUES (31112,1,'2020-01-08','import')");
  enroll();
  const diagnostics: SearchDiagnostics = {
    total: 1,
    accepted: 0,
    candidates: [{ ...sample, reason: "title" }],
  };
  lookup.mockImplementationOnce((_target, _signal, observe) => {
    observe?.(diagnostics);
    return Promise.resolve({ status: "empty" });
  });
  expect(await search(owner, cinemaQueue, signal)).toEqual({ status: "empty" });
  expect(events()).toEqual([
    {
      kind: "cinema-search",
      tmdbId: 3111,
      episodeId: 31111,
      season: 1,
      episode: 1,
      intent: "queue",
      outcome: "empty",
      ...diagnostics,
    },
  ]);
});

it.each(["unmapped", "cancelled", "unavailable"] as const)(
  "keeps the %s outcome with no observed index entries",
  async (status) => {
    enroll();
    lookup.mockResolvedValueOnce({ status });
    expect(await search(owner, cinemaSelected, signal)).toEqual({ status });
    expect(events()).toMatchObject([{ outcome: status, total: 0, accepted: 0, candidates: [] }]);
  },
);

it("discards an in-flight search across a consent change", async () => {
  enroll();
  lookup.mockImplementationOnce((_target, _signal, observe) => {
    changeResearch({ action: "stop", revision: researchStatus().revision });
    enroll();
    observe?.({ total: 1, accepted: 1, candidates: [sample] });
    return Promise.resolve({ status: "matches", candidates: [file] });
  });
  expect((await search(owner, cinemaSelected, signal)).status).toBe("matches");
  expect(events()).toEqual([]);
});

it("keeps the playback choice when optional research storage fails", async () => {
  enroll();
  getDatabase().$client.exec(`
    CREATE TEMP TRIGGER reject_search BEFORE INSERT ON kv WHEN new.key GLOB 'research/event/*'
    BEGIN SELECT RAISE(ABORT, 'storage failure'); END;
  `);
  lookup.mockImplementationOnce((_target, _signal, observe) => {
    observe?.({ total: 1, accepted: 1, candidates: [sample] });
    return Promise.resolve({ status: "matches", candidates: [file] });
  });
  expect((await search(owner, cinemaSelected, signal)).status).toBe("matches");
  expect(researchStatus()).toMatchObject({ count: 0, gaps: 1 });
});
