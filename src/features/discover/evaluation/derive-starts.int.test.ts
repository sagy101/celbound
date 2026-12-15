import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../../db/client";
import { hashPassphrase } from "../../../lib/passphrase";
import { listLibrary, requireShow } from "../../show/library";
import { removeShow } from "../../show/server";
import { changeEpisode, markUpTo } from "../../show/tracking";
import { undoWatchChange } from "../../show/watch-undo";
import { deriveStarts } from "./derive-starts";
import { freeze, publishable, windowMs, type Snapshot } from "./snapshot";
import { sample } from "./synthetic";

const dir = mkdtempSync(join(tmpdir(), "celbound-starts-"));
const edition = sample();
const id = 201;
const clock = (ms: number) => vi.setSystemTime(edition.cutoff + ms);
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
  vi.stubEnv("DISCOVER_MEASUREMENT", "0");
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterAll(() => {
  getDatabase().$client.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function add() {
  const now = new Date().toISOString();
  const db = getDatabase().$client;
  db.prepare(
    "INSERT INTO show VALUES (?,'Rain','Rain','',NULL,NULL,'Ended',NULL,'[]','[]',NULL,?,?,?)",
  ).run(id, now, now, now);
  for (const n of [1, 2, 3])
    db.prepare(
      `INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date)
      VALUES(?,?,1,?,'Chapter','2026-01-01')`,
    ).run(n, id, n);
}

beforeEach(() => {
  getDatabase().$client.exec("DELETE FROM show; DELETE FROM kv;");
  clock(1);
  add();
});

const watched = () => requireShow(id).episodes.filter((e) => e.watched);

// Capture prior progress before each gesture. A later correction cannot change that count.
function witness(episodeNumber: number, action: "episode" | "bulk" = "episode") {
  return {
    at: Date.now(),
    source: "manual",
    action,
    seasonNumber: 1,
    episodeNumber,
    priorWatches: watched().length,
    undone: false,
  };
}

async function credited(
  marks: ReturnType<typeof witness>[],
  history: "new" | "readded" = "new",
  snapshots: Snapshot[] = [],
) {
  const frozen = freeze([edition, ...snapshots]);
  const observedThrough = Math.max(...frozen.cases.map((s) => s.cutoff)) + windowMs;
  const data = {
    version: 1,
    sha256: frozen.sha256,
    continuous: true,
    observedFrom: edition.cutoff,
    observedThrough,
    series: publishable(edition).map(({ tmdbId }) => ({
      tmdbId,
      history: tmdbId === id ? history : "new",
      marks: tmdbId === id ? marks : [],
    })),
  };
  const { labels } = await deriveStarts(frozen, data, observedThrough);
  return labels.outcomes.flatMap(({ start }) => (start ? [start.episodeNumber] : []));
}

it.each(["before", "after"])(
  "scores identical final watches by whether Undo came %s the tap",
  async (when) => {
    clock(10);
    const first = witness(1);
    const { undoToken } = changeEpisode(1, true, id);
    function correct(ms: number) {
      clock(ms);
      expect(undoWatchChange(undoToken ?? "", id).restored).toBe(1);
      first.undone = true;
    }
    if (when === "before") correct(20);
    clock(30);
    const next = witness(2);
    expect(changeEpisode(2, true, id).undoToken).toBeTruthy();
    if (when === "after") correct(40);
    expect(watched().map((e) => e.episodeNumber)).toEqual([2]);
    expect(next.priorWatches).toBe(when === "before" ? 0 : 1);
    expect(await credited([first, next])).toEqual(when === "before" ? [2] : []);
  },
);

it.each([false, true])(
  "resolves each bulk row after partial Undo and a later restoration (%s)",
  async (restore) => {
    clock(10);
    const bulk = [witness(1, "bulk"), witness(2, "bulk")];
    const token = markUpTo(id, 1, 2);
    const revision = requireShow(id).lastActivityAt;
    clock(20);
    const correction = changeEpisode(1, false, id);
    clock(30);
    expect(undoWatchChange(token ?? "", id)).toEqual({ restored: 1, skipped: 1 });
    clock(40);
    const next = witness(3);
    expect(next.priorWatches).toBe(0);
    expect(changeEpisode(3, true, id).undoToken).toBeTruthy();
    if (restore) {
      clock(50);
      expect(undoWatchChange(correction.undoToken ?? "", id).restored).toBe(1);
    }
    // A skipped mark may still be unwatched, or Undo may have restored its original revision.
    const live = watched();
    for (const mark of bulk)
      mark.undone = !live.some(
        (e) => e.episodeNumber === mark.episodeNumber && e.changedAt === revision,
      );
    expect(bulk.map((m) => m.undone)).toEqual([!restore, true]);
    expect(await credited([...bulk, next])).toEqual(restore ? [] : [3]);
  },
);

it.each(["before", "after"])("verifies repeat membership %s the first watch", async (when) => {
  const snapshot = (caseId: number) => ({
    ...edition,
    caseId,
    cutoff: Date.now(),
    library: listLibrary().map((s) => s.tmdbId),
    stale: [1],
  });
  clock(5);
  const snapshots = [snapshot(2)];
  function replace(ms: number) {
    clock(ms);
    removeShow(id);
    const absent = snapshot(3);
    clock(ms + 1);
    add();
    return absent;
  }
  if (when === "before") snapshots.push(replace(10));
  clock(20);
  const first = witness(1);
  expect(changeEpisode(1, true, id).undoToken).toBeTruthy();
  if (when === "after") snapshots.push(replace(30));
  expect(watched().length).toBe(when === "before" ? 1 : 0);
  if (when === "before") {
    expect(await credited([first], "readded", snapshots)).toEqual([]);
    await expect(credited([first], "new", snapshots)).rejects.toThrow(/membership/);
  } else {
    expect(await credited([first], "new", snapshots)).toEqual([1]);
  }
});
