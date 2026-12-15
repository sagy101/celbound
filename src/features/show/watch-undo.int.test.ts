import { readHomeFeed } from "../up-next/read-feed";
import { watchFromHome } from "../up-next/watch-from-home";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { episodes, kv, shows, watchStates } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
import { changeEpisode, setEpisodeWatched, setSeasonWatched, markUpTo } from "./tracking";
import { undoWatchChange } from "./watch-undo";

const dir = mkdtempSync(join(tmpdir(), "tracktv-watch-undo-"));
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
});
beforeEach(() => {
  const db = getDatabase();
  db.insert(shows)
    .values({
      tmdbId: 1,
      name: "First",
      originalName: "First",
      overview: "",
      tmdbStatus: "Ended",
      genres: [],
      networks: [],
      addedAt: "2020",
      refreshedAt: "2020",
      lastActivityAt: "2020",
    })
    .run();
  for (const n of [1, 2, 3])
    db.insert(episodes)
      .values({
        tmdbId: n,
        showId: 1,
        seasonNumber: 1,
        episodeNumber: n,
        name: "Episode " + String(n),
      })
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
const rows = () => getDatabase().select().from(watchStates).orderBy(watchStates.episodeId).all();
function token(receipt: string | null) {
  if (!receipt) throw new Error("Expected undo receipt");
  return receipt;
}
it("keeps the other tab's earlier episode mark when a stale season command is undone", () => {
  setEpisodeWatched(2, true);
  const prior = rows();
  const receipt = token(setSeasonWatched(1, 1, true));
  expect(rows()).toHaveLength(3);
  expect(rows().find((row) => row.episodeId === 2)).toEqual(prior[0]);
  undoWatchChange(receipt, 1);
  expect(rows()).toEqual(prior);
  expect(setEpisodeWatched(2, true)).toBeNull();
});
it("restores the exact import timestamp, source and absence of prior episode decisions", () => {
  const db = getDatabase();
  db.insert(watchStates)
    .values({ episodeId: 1, watched: true, source: "import", changedAt: "2020-01-01" })
    .run();
  const prior = rows();
  undoWatchChange(token(setEpisodeWatched(1, false, 1)), 1);
  expect(rows()).toEqual(prior);
  undoWatchChange(token(markUpTo(1, 1, 3)), 1);
  expect(rows()).toEqual(prior);
});
it("protects intervening same-millisecond edits and applies only unaffected receipt entries", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-02-01"));
  const receipt = token(setSeasonWatched(1, 1, true));
  setEpisodeWatched(2, false);
  setEpisodeWatched(2, true);
  const second = rows().find((row) => row.episodeId === 2);
  expect(undoWatchChange(receipt, 1)).toMatchObject({ restored: 2, skipped: 1 });
  expect(rows()).toEqual([second]);
  expect(undoWatchChange(receipt, 1)).toMatchObject({ restored: 0 });
});
it("rejects unauthorized scope and expires server-side after the visible undo window", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-02-01"));
  const receipt = token(setEpisodeWatched(2, true, 1));
  expect(() => {
    setEpisodeWatched(2, false, 9);
  }).toThrow(/episode/i);
  expect(undoWatchChange(receipt, 9)).toMatchObject({ restored: 0 });
  expect(rows()[0]?.watched).toBe(true);
  const other = token(setEpisodeWatched(1, true, 1));
  vi.advanceTimersByTime(59999);
  expect(undoWatchChange(other, 1)).toMatchObject({ restored: 1 });
  vi.advanceTimersByTime(1);
  expect(undoWatchChange(receipt, 1)).toMatchObject({ restored: 0 });
  expect(rows()[0]?.watched).toBe(true);
});

it("keeps an absent decision absent when a stale single-episode unwatch changes nothing", () => {
  expect(setEpisodeWatched(2, false, 1)).toBeNull();
  expect(rows()).toEqual([]);
});

it.each([
  ["Ended", "completed"],
  ["Canceled", "completed"],
  ["Returning Series", "caught-up"],
])(
  "announces the final aired watch only for the tap that closed a gap (%s)",
  (tmdbStatus, expected) => {
    const db = getDatabase();
    db.update(shows).set({ tmdbStatus }).run();
    db.update(episodes).set({ airDate: "2020-01-01" }).run();
    db.insert(watchStates)
      .values({ episodeId: 3, watched: true, source: "import", changedAt: "2020-01-01" })
      .run();
    expect(changeEpisode(1, true).milestone).toBeNull();
    const saved = changeEpisode(2, true, 1);
    expect(saved.milestone).toBe(expected);
    expect(changeEpisode(2, true)).toEqual({ undoToken: null, milestone: null });
    expect(undoWatchChange(token(saved.undoToken))).toEqual({ restored: 1, skipped: 0 });
    expect(changeEpisode(2, true).milestone).toBe(expected);
    const correction = changeEpisode(2, false);
    expect(correction.milestone).toBeNull();
    expect(undoWatchChange(token(correction.undoToken))).toEqual({ restored: 1, skipped: 0 });
    expect(changeEpisode(2, true).milestone).toBeNull();
  },
);

it("excludes undated, future and special marks even after a one-episode finish", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T23:59:00Z"));
  const db = getDatabase();
  db.$client.exec(`
    UPDATE episode SET air_date='2026-12-31' WHERE tmdb_id=1;
    UPDATE episode SET air_date='2027-01-01' WHERE tmdb_id=2;
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      VALUES(4,1,0,1,'Special','2020-01-01');
  `);
  expect(changeEpisode(1, true).milestone).toBe("completed");
  for (const id of [2, 3, 4]) {
    const result = changeEpisode(id, true);
    expect(result.milestone).toBeNull();
    expect(result.undoToken).toBeTruthy();
  }
});

it.each(["paused", "dropped"] as const)(
  "keeps a %s series quiet even on its final mark",
  (manualStatus) => {
    const db = getDatabase();
    db.update(shows).set({ manualStatus }).run();
    db.update(episodes).set({ airDate: "2020-01-01" }).run();
    const bulk = markUpTo(1, 1, 2);
    expect(typeof bulk).toBe("string");
    expect(changeEpisode(3, true).milestone).toBeNull();
  },
);

it("keeps Undo and duplicate saves compatible with tabs opened before the upgrade", () => {
  openingCard();
  const legacy = watchFromHome(2);
  if (typeof legacy !== "string") throw Error("Expected an undo token");
  expect(watchFromHome(2)).toBeNull();
  expect(undoWatchChange(legacy)).toMatchObject({ restored: 1 });
  expect(() => watchFromHome(2)).toThrow(/reload/i);
  expect(() => watchFromHome({ episodeId: 2 })).toThrow(/reload/i);
  const [entry] = readHomeFeed("2026-01-01", null).queue;
  if (!entry) throw Error("Expected the restored episode");
  const current = watchFromHome({ episodeId: 2, expected: entry.expected });
  if (!current || typeof current === "string" || !("undoToken" in current))
    throw Error("Expected a watch receipt");
  expect(watchFromHome(2)).toBeNull();
  expect(watchFromHome({ episodeId: 2 })).toEqual({ undoToken: null, milestone: null });
  expect(undoWatchChange(token(current.undoToken))).toMatchObject({ restored: 1 });
});

function openingCard() {
  const db = getDatabase();
  db.$client.exec("UPDATE episode SET air_date='2020-01-01'");
  db.insert(watchStates)
    .values({ episodeId: 1, watched: true, source: "import", changedAt: "2020-01-01" })
    .run();
  return {
    episodeId: 2,
    expected: { showId: 1, season: 1, episode: 2, addedAt: "2020", changedAt: null },
  };
}

it.each([
  [
    "a new Unwatch of the same episode",
    () => {
      setEpisodeWatched(2, true);
      setEpisodeWatched(2, false);
    },
  ],
  [
    "a changed first gap",
    () => {
      setEpisodeWatched(3, true);
      setEpisodeWatched(1, false);
    },
  ],
  [
    "a postponed release",
    () => {
      getDatabase().$client.exec("UPDATE episode SET air_date='2099-01-01' WHERE tmdb_id=2");
    },
  ],
  [
    "a pause",
    () => {
      getDatabase().$client.exec("UPDATE show SET manual_status='paused'");
    },
  ],
  [
    "a replacement library entry",
    () => {
      getDatabase().$client.exec("UPDATE show SET added_at='2026-01-01'");
    },
  ],
  [
    "a removed series",
    () => {
      getDatabase().delete(shows).run();
    },
  ],
  [
    "an inactive episode",
    () => {
      getDatabase().$client.exec("UPDATE episode SET active=0 WHERE tmdb_id=2");
    },
  ],
  [
    "a moved season",
    () => {
      getDatabase().$client.exec("UPDATE episode SET season_number=2 WHERE tmdb_id>=2");
    },
  ],
  [
    "a corrected episode number",
    () => {
      getDatabase().$client.exec(
        "UPDATE episode SET episode_number=4 WHERE tmdb_id=3; UPDATE episode SET episode_number=3 WHERE tmdb_id=2",
      );
    },
  ],
] as const)("leaves the library intact when a queued Watch arrives after %s", (_, change) => {
  const request = openingCard();
  change();
  const db = getDatabase();
  const snapshot = () => ({
    marks: rows(),
    library: db.select().from(shows).all(),
    receipts: db.select().from(kv).all(),
  });
  const previous = snapshot();
  const result = watchFromHome(request);
  expect(snapshot()).toEqual(previous);
  expect(result).toEqual({ conflict: true });
});

it("allows a fresh queued Watch after an unrelated edit and restores the exact state", () => {
  const request = openingCard();
  setEpisodeWatched(3, true);
  const previous = rows();
  const result = watchFromHome(request);
  if (!result || typeof result === "string" || !("undoToken" in result))
    throw Error("Expected receipt");
  expect(result.milestone).toBe("completed");
  expect(watchFromHome(request)).toEqual({ undoToken: null, milestone: null });
  expect(undoWatchChange(token(result.undoToken))).toEqual({ restored: 1, skipped: 0 });
  expect(rows()).toEqual(previous);
});

for (const request of [2, { episodeId: 2 }]) {
  it.each(["correction", "earlier gap", "paused"])(
    "requires an older Up Next tab to reload after progress changes (%s) · " + typeof request,
    (change) => {
      const { expected } = openingCard();
      if (change === "correction") {
        setEpisodeWatched(2, true);
        setEpisodeWatched(2, false);
      } else if (change === "earlier gap") {
        setEpisodeWatched(3, true);
        setEpisodeWatched(1, false);
      } else {
        getDatabase().$client.exec("UPDATE show SET manual_status='paused'");
      }
      const before = rows();
      const receipts = () => getDatabase().select().from(kv).all();
      const saved = receipts();
      expect(() => watchFromHome(request)).toThrow(/reload/i);
      expect(rows()).toEqual(before);
      expect(receipts()).toEqual(saved);
      if (change === "correction") {
        const current = before.find((row) => row.episodeId === 2);
        if (!current) throw Error("Missing correction");
        const result = watchFromHome({
          episodeId: 2,
          expected: { ...expected, changedAt: current.changedAt },
        });
        expect(result).toHaveProperty("undoToken", expect.any(String));
      }
    },
  );
}

it.each(["episode", "season"])(
  "keeps a newer Undo when an old %s Undo finally arrives",
  (scope) => {
    const earlier = token(
      scope === "episode" ? setEpisodeWatched(2, true) : setSeasonWatched(1, 1, true),
    );
    const original = rows().find((row) => row.episodeId === 2);
    const current = token(setEpisodeWatched(2, false));
    expect(undoWatchChange(current, 1, "phone")).toEqual({ restored: 1, skipped: 0 });
    const activity = getDatabase().select().from(shows).get()?.lastActivityAt;
    expect(undoWatchChange(earlier, 1, "desktop")).toEqual({
      restored: scope === "episode" ? 0 : 2,
      skipped: 1,
    });
    expect(rows()).toEqual([original]);
    expect(getDatabase().select().from(shows).get()?.lastActivityAt).toBe(activity);
  },
);

it("keeps the most recent correction when the same manual watch is restored twice", () => {
  const earlier = token(setEpisodeWatched(2, true));
  const original = rows();
  for (const tab of ["phone", "desktop"]) {
    const undo = token(setEpisodeWatched(2, false));
    expect(undoWatchChange(undo, 1, tab)).toEqual({ restored: 1, skipped: 0 });
  }
  expect(undoWatchChange(earlier, 1, "phone")).toEqual({ restored: 0, skipped: 1 });
  expect(rows()).toEqual(original);
});
