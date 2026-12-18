import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it, expect } from "vitest";
import { openDatabase } from "./client";
import journal from "./migrations/meta/_journal.json";
import { shows, episodes, watchStates, playbackProgress } from "./schema";

it("upgrades the existing library, allows an older migrator to edit, and restores resume data on return", () => {
  const dir = mkdtempSync(join(tmpdir(), "cinema-upgrade-"));
  const old = join(dir, "old");
  function boot(run: (db: ReturnType<typeof openDatabase>) => void, migrations?: string) {
    const db = openDatabase(dir, migrations);
    try {
      run(db);
    } finally {
      db.$client.close();
    }
  }
  try {
    mkdirSync(join(old, "meta"), { recursive: true });
    const entries = journal.entries.slice(0, 3);
    writeFileSync(join(old, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
    for (const { tag } of entries) {
      const file = tag + ".sql";
      copyFileSync(join(import.meta.dirname, "migrations", file), join(old, file));
    }
    boot((db) => {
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
      db.insert(episodes)
        .values({ tmdbId: 1, showId: 1, seasonNumber: 1, episodeNumber: 1, name: "Pilot" })
        .run();
      db.insert(watchStates)
        .values({ episodeId: 1, watched: true, source: "import", changedAt: "2020" })
        .run();
    }, old);
    boot((db) => {
      expect(db.select().from(watchStates).get()?.source).toBe("import");
      db.insert(playbackProgress)
        .values({
          episodeId: 1,
          addedAt: "2020",
          cut: "a".repeat(64),
          position: 40.5,
          duration: 100,
          intervals: [[0, 40.5]],
          mode: "ranges",
          revision: 1,
          consumed: false,
        })
        .run();
    });
    boot((db) => {
      expect(db.select().from(watchStates).get()?.watched).toBe(true);
      db.update(watchStates).set({ watched: false, source: "manual", changedAt: "2021" }).run();
    }, old);
    boot((db) => {
      expect(db.select().from(watchStates).get()?.watched).toBe(false);
      expect(db.select().from(playbackProgress).get()).toMatchObject({
        position: 40.5,
        intervals: [[0, 40.5]],
      });
      expect(db.$client.pragma("foreign_key_check")).toEqual([]);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
