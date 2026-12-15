import { readFinishVote, setFinishVote } from "./finish-votes";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getDatabase, openDatabase } from "../../db/client";
import { episodes, kv, shows, watchStates } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
import { withContext } from "../../domain/taste/profile";
import { choosePicks } from "../../domain/recommend/rank";
import { observations } from "../discover/library-taste";
import { saveProfile } from "../discover/state";
import { editionRevision } from "../discover/revision";
import { watchProvenance } from "./watch-provenance";
import { listLibrary } from "./library";
import { setEpisodeWatched } from "./tracking";
import { undoWatchChange } from "./watch-undo";
import { removeShow } from "./server";

const dir = mkdtempSync(join(tmpdir(), "celbound-votes-"));
const now = Date.UTC(2026, 11, 14);
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  const db = getDatabase();
  db.insert(shows)
    .values({
      tmdbId: 7,
      name: "Sky",
      originalName: "Sky",
      overview: "",
      tmdbStatus: "Ended",
      genres: ["Mystery"],
      networks: [],
      addedAt: "2020",
      refreshedAt: "2020",
      lastActivityAt: "2020",
    })
    .run();
  db.insert(episodes)
    .values({
      tmdbId: 70,
      showId: 7,
      seasonNumber: 1,
      episodeNumber: 1,
      name: "Arrival",
      airDate: "2020-01-01",
    })
    .run();
  db.insert(watchStates)
    .values({ episodeId: 70, source: "import", watched: true, changedAt: "2020-01-01" })
    .run();
});
afterEach(() => {
  vi.useRealTimers();
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});
afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const trait = "Genre: Mystery";
function taste() {
  const { events, context } = observations(listLibrary(), [], new Map(), watchProvenance());
  const profile = saveProfile(events, Date.now(), new Set(events.map((e) => e.key)));
  const weights = withContext(profile, context);
  const pair = [trait, "Genre: Comedy"].map((key, i) => ({
    id: i + 1,
    features: { [key]: 1 },
    quality: 80,
    popularity: 100,
    genres: [],
    recommendedBy: null,
  }));
  return { strength: weights[trait], winner: choosePicks(pair, weights)[0]?.id };
}

it("invalidates Discover and changes the order of a close pair for a persisted negative vote", () => {
  const original = editionRevision();
  expect(taste()).toEqual({ strength: 1, winner: 1 });
  getDatabase()
    .insert(kv)
    .values({ key: "show.finish/7", value: JSON.stringify({ choice: "down", revision: now }) })
    .run();
  expect(taste()).toEqual({ strength: -6, winner: 2 });
  expect(editionRevision()).not.toEqual(original);
});
it("updates a vote once across retries, persists it on disk and leaves watch activity untouched", () => {
  const original = listLibrary();
  const baseline = editionRevision();
  const first = setFinishVote(7, "up", 0);
  expect(first.vote.choice).toBe("up");
  const after = editionRevision();
  expect(after).not.toBe(baseline);
  const writes = () => getDatabase().$client.prepare("SELECT total_changes()").pluck().get();
  const count = writes();
  vi.setSystemTime(now + 1000);
  expect(setFinishVote(7, "up", 0)).toEqual(first);
  expect(writes()).toEqual(count);
  expect(editionRevision()).toBe(after);
  const other = openDatabase(dir);
  try {
    expect(readFinishVote(7, other)).toEqual(first.vote);
  } finally {
    other.$client.close();
  }
  expect(listLibrary()).toEqual(original);
});
it("replaces prior evidence across reversals and clears, then rejects an obsolete retry", () => {
  const up = setFinishVote(7, "up", 0);
  expect(taste().strength).toBe(8);
  const down = setFinishVote(7, "down", up.vote.revision);
  expect(taste()).toEqual({ strength: -6, winner: 2 });
  expect(taste()).toEqual({ strength: -6, winner: 2 });
  const clear = setFinishVote(7, null, down.vote.revision);
  expect(taste()).toEqual({ strength: 1, winner: 1 });
  expect(setFinishVote(7, "down", up.vote.revision)).toEqual({ vote: clear.vote, conflict: true });
  expect(readFinishVote(7)).toEqual(clear.vote);
});
it("decays the vote without aging imported context and suppresses it until completion returns", () => {
  setFinishVote(7, "up", 0);
  expect(taste().strength).toBe(8);
  vi.setSystemTime(now + 365 * 86400000);
  expect(taste().strength).toBeCloseTo(4.5);
  const token = setEpisodeWatched(70, false);
  if (!token) throw Error("Undo receipt missing");
  expect(taste().strength).toBe(0);
  expect(() => setFinishVote(7, "down", now)).toThrow(/completed/i);
  undoWatchChange(token);
  expect(taste().strength).toBeCloseTo(4.5);
  removeShow(7);
  expect(readFinishVote(7).choice).toBeNull();
  expect(taste().strength).toBe(0);
});
it("rolls back a rejected update and permits an unchanged retry", () => {
  const initial = setFinishVote(7, "up", 0);
  const db = getDatabase().$client;
  db.exec(
    "CREATE TRIGGER reject_vote BEFORE UPDATE ON kv WHEN new.key='show.finish/7' BEGIN SELECT RAISE(ABORT,'write rejected'); END",
  );
  try {
    expect(() => setFinishVote(7, "down", initial.vote.revision)).toThrow(/write rejected/i);
    expect(readFinishVote(7)).toEqual(initial.vote);
  } finally {
    db.exec("DROP TRIGGER reject_vote");
  }
  expect(setFinishVote(7, "down", initial.vote.revision).vote.choice).toBe("down");
});

it("keeps a delayed first vote off a replacement membership with the same ballot revision", () => {
  const result = setFinishVote(7, "down", 0, "2019");
  expect(result.conflict).toBe(true);
  expect(readFinishVote(7)).toEqual({ choice: null, revision: 0 });
  expect(setFinishVote(7, "up", 0, "2020").conflict).toBe(false);
});

it.each(["incomplete", "removed"])("refreshes a stale ballot when a show is %s", (state) => {
  if (state === "removed") removeShow(7);
  else setEpisodeWatched(70, false);
  expect(setFinishVote(7, "up", 0, "2020").conflict).toBe(true);
  expect(readFinishVote(7).choice).toBeNull();
});
