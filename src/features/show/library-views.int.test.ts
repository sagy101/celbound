import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { hashPassphrase } from "../../lib/passphrase";
import { librarySnapshot, listLibraryCards, listSearchTitles } from "./library-views";

const dir = mkdtempSync(join(tmpdir(), "tracktv-library-"));
beforeAll(async () => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase(randomBytes(24).toString("hex")));
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.setSystemTime(new Date("2026-01-05T18:00:00Z"));
  getDatabase().$client.exec(`
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<6)
    INSERT INTO show
    SELECT n,'Series '||n,'Original '||n,'Overview','/poster.jpg',NULL,
      CASE n WHEN 3 THEN 'Canceled' ELSE 'Returning Series' END,'2020-01-01','[]','[]',
      CASE n WHEN 4 THEN 'paused' WHEN 5 THEN 'dropped' END,
      '2020-01-01',CASE n WHEN 6 THEN '2026-01-05' ELSE '2020-01-01' END,'2020-01-01' FROM ids;
    INSERT INTO episode(tmdb_id,show_id,season_number,episode_number,name,air_date,active)
    VALUES (1,6,1,1,'Watched','2025-01-05',1),
           (2,6,1,2,'Today','2026-01-05',1),
           (3,6,1,3,'Future','2026-01-14',1),
           (4,6,2,1,'Sooner','2026-01-10',1),
           (5,6,0,1,'Special','2026-01-01',1),
           (6,6,0,2,'Special','2026-01-06',1),
           (7,6,2,2,'Undated',NULL,1),
           (8,6,2,3,'Withdrawn','2026-01-04',0),
           (9,6,2,4,'Withdrawn','2026-01-07',0),
           (10,2,1,1,'Aired','2026-01-04',1),
           (11,3,1,1,'Finale','2026-01-04',1);
    INSERT INTO watch_state
    SELECT tmdb_id,tmdb_id != 2,'2026-01-05','manual' FROM episode;
  `);
});
afterAll(() => {
  getDatabase().$client.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it("sends one progress summary per show, including empty shelves and manual statuses", () => {
  const cards = listLibraryCards();
  const version = { addedAt: "2020-01-01", changedAt: "2026-01-05" };
  expect(cards[0]).toEqual({
    show: {
      tmdbId: 6,
      name: "Series 6",
      originalName: "Original 6",
      posterPath: "/poster.jpg",
      lastActivityAt: "2026-01-05",
      status: "watching",
    },
    facts: { total: 2, watched: 1, nextAir: "2026-01-10", progress: 0.5 },
    spine: {
      watch: { id: 2, season: 1, episode: 2, version },
      unwatch: { id: 1, season: 1, episode: 1, version },
    },
  });
  expect(cards[1]?.spine).toEqual({ watch: null, unwatch: null });
  expect(cards[2]?.spine).toEqual({
    watch: null,
    unwatch: { id: 10, season: 1, episode: 1, version },
  });
  expect(cards[1]?.facts).toEqual({ total: 0, watched: 0, nextAir: null, progress: 0 });
  expect(cards.map(({ show }) => show.status)).toEqual([
    "watching",
    "plan",
    "caught-up",
    "completed",
    "paused",
    "dropped",
  ]);
});

it("returns just the fields needed to find local titles, most recent first", () => {
  const titles = listSearchTitles();
  expect(titles.map((row) => row.tmdbId)).toEqual([6, 1, 2, 3, 4, 5]);
  expect(titles[0]).toEqual({
    tmdbId: 6,
    name: "Series 6",
    originalName: "Original 6",
    posterPath: "/poster.jpg",
    firstAirDate: "2020-01-01",
  });
});

it("reuses a shelf only while the rendered facts and both spine actions match", () => {
  const initial = librarySnapshot();
  if (!initial) throw Error("Expected full library");
  expect(librarySnapshot(initial.revision)).toBeNull();
  const db = getDatabase().$client;
  try {
    db.exec(
      "UPDATE watch_state SET watched=CASE episode_id WHEN 1 THEN 0 ELSE 1 END WHERE episode_id IN (1,2)",
    );
    const next = librarySnapshot(initial.revision);
    expect(next?.cards[0]?.facts).toEqual(initial.cards[0]?.facts);
    expect(next?.cards[0]?.spine.watch?.id).toBe(1);
    expect(next?.cards[0]?.spine.unwatch?.id).toBe(2);
    db.exec(
      "UPDATE watch_state SET watched=CASE episode_id WHEN 1 THEN 1 ELSE 0 END WHERE episode_id IN (1,2)",
    );
    expect(librarySnapshot(initial.revision)).toBeNull();
    vi.setSystemTime(new Date("2026-01-10T00:00:01Z"));
    expect(librarySnapshot(initial.revision)?.cards[0]?.facts.total).toBeGreaterThan(2);
  } finally {
    vi.setSystemTime(new Date("2026-01-05T18:00:00Z"));
    db.exec(
      "UPDATE watch_state SET watched=CASE episode_id WHEN 1 THEN 1 ELSE 0 END WHERE episode_id IN (1,2)",
    );
  }
});

it.each([1, 2])("invalidates a shelf when only the revision of target %i changes", (id) => {
  const initial = librarySnapshot();
  if (!initial) throw Error("Expected full library");
  const update = getDatabase().$client.prepare(
    "UPDATE watch_state SET changed_at=? WHERE episode_id=?",
  );
  try {
    update.run("2026-01-05T17:01:00Z", id);
    const current = librarySnapshot(initial.revision);
    const action = id === 1 ? "unwatch" : "watch";
    expect(current?.cards[0]?.spine[action]?.version.changedAt).toBe("2026-01-05T17:01:00Z");
    expect(current?.cards[0]?.facts).toEqual(initial.cards[0]?.facts);
  } finally {
    update.run("2026-01-05", id);
  }
});
