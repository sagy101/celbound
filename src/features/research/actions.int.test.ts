import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv, shows } from "../../db/schema";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { latestVerifiedIdMap } from "../../integrations/idmap/client";
import { registerIssue, recordView } from "../discover/measurement/exposure";
import { rememberCard } from "../discover/state";
import { addDiscoverPick, dismissPick } from "../discover/server";
import { addShow, addWithReceipt, getShow, removeShow, setManualStatus } from "../show/server";
import { readFinishVote, setFinishVote } from "../show/finish-votes";
import { actionsEvent } from "./actions-event";
import { changeResearch, researchStatus } from "./store.server";

setupSuiteDatabase("celbound-actions-");

const tmdbId = 71;
const animeId = 501;
vi.mock("../../integrations/idmap/client", () => ({
  isVerifiedAnime: () => true,
  requireAnime: () => Promise.resolve(),
  loadIdMap: () => Promise.resolve(new Map()),
  latestVerifiedIdMap: vi.fn(
    () =>
      new Map([
        [501, { tmdbId: 71, season: 1 }],
        [502, { tmdbId: 71, season: 1 }],
        [503, { tmdbId: 71, season: 2 }],
      ]),
  ),
}));

vi.mock("../../integrations/tmdb/client", () => ({
  downloadShow: (id: number) =>
    Promise.resolve({
      show: {
        tmdbId: id,
        name: "Folded Sky",
        originalName: "Folded Sky",
        overview: "",
        tmdbStatus: "Ended",
        genres: [],
        networks: [],
      },
      episodes: [
        {
          tmdbId: 74,
          showId: id,
          name: "Morning",
          seasonNumber: 1,
          episodeNumber: 1,
          airDate: "2020-01-01",
        },
      ],
    }),
}));

function start() {
  return changeResearch({
    action: "start",
    revision: researchStatus().revision,
    days: 90,
    archive: false,
    interactions: false,
  });
}

function actions() {
  const events = getDatabase()
    .$client.prepare<[], { value: string }>(
      `SELECT value FROM kv WHERE key GLOB 'research/event/*'
       AND json_extract(value, '$.payload.kind')='actions' ORDER BY rowid`,
    )
    .all();
  const action = z.object({ scope: z.literal("library"), payload: actionsEvent });
  return events.map(({ value }) => action.parse(JSON.parse(value)).payload);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 10, 15));
});

afterEach(() => {
  vi.useRealTimers();
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});

it("observes a dismissal once per release across retries and aliases", async () => {
  start();
  for (const id of [501, 502, 503]) rememberCard(id, tmdbId, {});
  await expect(dismissPick(animeId, 72)).rejects.toThrow(/changed/);
  expect(actions()).toEqual([]);
  await dismissPick(animeId, tmdbId);
  await dismissPick(animeId, tmdbId);
  await dismissPick(502, tmdbId);
  await dismissPick(503, tmdbId);
  expect(actions()).toEqual([
    { kind: "actions", action: "dismiss", tmdbId, animeId },
    { kind: "actions", action: "dismiss", tmdbId, animeId: 503 },
  ]);
});

it("keeps each winning Add and the removed membership after its rows disappear", async () => {
  start();
  const first = new Date().toISOString();
  const race = await Promise.all([addWithReceipt(tmdbId), addWithReceipt(tmdbId)]);
  expect(race.filter((result) => result.inserted)).toHaveLength(1);
  setManualStatus(tmdbId, "paused");
  removeShow(tmdbId);
  removeShow(tmdbId);
  expect(getShow(tmdbId)).toBeNull();

  vi.setSystemTime(Date.now() + 100);
  const second = new Date().toISOString();
  rememberCard(animeId, tmdbId, {});
  await addDiscoverPick(tmdbId, animeId);
  expect(actions()).toEqual([
    {
      kind: "actions",
      action: "add",
      tmdbId,
      addedAt: first,
      source: "search",
      progress: "nothing",
      animeId: null,
    },
    {
      kind: "actions",
      action: "remove",
      tmdbId,
      addedAt: first,
      manualStatus: "paused",
      priorVote: { choice: null, revision: 0 },
    },
    {
      kind: "actions",
      action: "add",
      tmdbId,
      addedAt: second,
      source: "discover",
      progress: "nothing",
      animeId,
    },
  ]);
});

it("retains ordered vote, switch and Clear revisions and ignores stale or duplicate votes", async () => {
  start();
  const { addedAt } = await addShow(tmdbId, { kind: "aired" });
  const initial = { revision: 0, choice: null };
  const up = setFinishVote(tmdbId, "up", 0, addedAt).vote;
  setFinishVote(tmdbId, "up", 0, addedAt);
  expect(setFinishVote(tmdbId, "down", 0, addedAt).conflict).toBe(true);
  const down = setFinishVote(tmdbId, "down", up.revision, addedAt).vote;
  const clear = setFinishVote(tmdbId, null, down.revision, addedAt).vote;
  expect(readFinishVote(tmdbId)).toEqual(clear);
  expect(clear.revision).toBeGreaterThan(down.revision);
  removeShow(tmdbId);
  expect(readFinishVote(tmdbId)).toEqual(initial);
  expect(actions()).toMatchObject([
    { action: "add", source: "direct", progress: "aired", addedAt },
    { action: "vote", before: initial, after: up, addedAt },
    { action: "vote", before: up, after: down, addedAt },
    { action: "vote", before: down, after: clear, addedAt },
    { action: "remove", priorVote: clear, addedAt },
  ]);
});

it("rolls back an abandoned Add and rejects recording across enrollment boundaries", async () => {
  const beforeConsent = addShow(tmdbId);
  start();
  await beforeConsent;
  expect(actions()).toEqual([]);
  removeShow(tmdbId);
  rememberCard(animeId, tmdbId, {});
  vi.mocked(latestVerifiedIdMap).mockReturnValueOnce(undefined);
  const dismissal = dismissPick(animeId, tmdbId);
  const pending = addShow(tmdbId, { kind: "aired" });
  changeResearch({ action: "stop", revision: researchStatus().revision });
  start();
  const db = getDatabase();
  const issue = registerIssue(db, [{ id: animeId, tmdbId }], "local");
  if (!issue) throw Error("Missing published issue");
  recordView(db, { issue, id: animeId, position: 1, lead: true, kind: "dwell" });
  const seen = Date.now();
  vi.setSystemTime(seen + 10);
  const previous = researchStatus().count;
  await Promise.all([pending, dismissal]);
  const follow = db.$client
    .prepare("SELECT value FROM kv WHERE key GLOB 'discover/follow/*'")
    .pluck()
    .get();
  expect(follow).toBe(JSON.stringify({ seen }));
  expect(getShow(tmdbId)?.status).toBe("completed");
  expect(researchStatus().count).toBe(previous);
  removeShow(tmdbId);
  const count = researchStatus().count;
  await expect(
    addWithReceipt(tmdbId, { kind: "aired" }, () => {
      throw Error("changed pick");
    }),
  ).rejects.toThrow("changed pick");
  expect(getShow(tmdbId)).toBeNull();
  expect(researchStatus().count).toBe(count);
});

it("keeps the library write and reports the gap when optional recording fails", async () => {
  start();
  const db = getDatabase();
  db.$client.exec(`CREATE TEMP TRIGGER reject_observation BEFORE INSERT ON kv
    WHEN new.key GLOB 'research/event/*' BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END`);
  try {
    await addShow(tmdbId);
    expect(getShow(tmdbId)?.status).toBe("plan");
    expect(researchStatus()).toMatchObject({ count: 0, gaps: 1 });
  } finally {
    db.$client.exec("DROP TRIGGER reject_observation");
  }
});
