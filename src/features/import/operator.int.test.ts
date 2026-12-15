import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDatabase } from "../../db/client.ts";
import { episodes, shows, watchStates } from "../../db/schema.ts";

let dir: string;
let data: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tracktv-operator-"));
  data = join(dir, "data");
  file = join(dir, "episodes.csv");
  writeFileSync(file, "showname,season,episode,status\nInk,1,1,1");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});
function run(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["node_modules/jiti/lib/jiti-cli.mjs", "scripts/import-history.ts", ...args],
    { env: { ...process.env, TMDB_API_TOKEN: "" }, encoding: "utf8", timeout: 15000 },
  );
}
it("previews an empty library without creating a database", () => {
  const inputs = ["--data-dir", data, "--episodes", file];
  const fresh = run(...inputs);
  expect(fresh.status, fresh.stderr).toBe(2);
  expect(fresh.stdout).toContain('"unresolved": 1');
  expect(existsSync(data)).toBe(false);
});

function seedLibrary() {
  const db = openDatabase(data);
  db.insert(shows)
    .values({
      tmdbId: 10,
      name: "Ink",
      originalName: "Ink",
      overview: "",
      tmdbStatus: "Ended",
      genres: [],
      networks: [],
      addedAt: "2020",
      lastActivityAt: "2020",
      refreshedAt: "2020",
    })
    .run();
  db.insert(episodes)
    .values({ tmdbId: 11, showId: 10, seasonNumber: 1, episodeNumber: 1, name: "Pilot" })
    .run();
  db.$client.close();
}

it("keeps an existing library intact on preview and rejects conflicting modes", () => {
  seedLibrary();
  const inputs = ["--data-dir", data, "--episodes", file];
  const bytes = readFileSync(join(data, "tracktv.sqlite"));
  const preview = run(...inputs, "--dry-run");
  expect(preview.status, preview.stderr).toBe(0);
  expect(preview.stdout).toContain('"ready": 1');
  expect(readFileSync(join(data, "tracktv.sqlite"))).toEqual(bytes);
  expect(run(...inputs, "--dry-run", "--apply").status).toBe(1);
  expect(readFileSync(join(data, "tracktv.sqlite"))).toEqual(bytes);
});

it("persists an explicit apply exactly once across process restarts", () => {
  seedLibrary();
  const inputs = ["--data-dir", data, "--episodes", file];
  expect(run(...inputs, "--apply").stdout).toContain('"applied": 1');
  expect(run(...inputs, "--apply").stdout).toContain('"applied": 0');
  const check = openDatabase(data);
  try {
    expect(check.select().from(watchStates).all()).toMatchObject([
      { episodeId: 11, watched: true },
    ]);
  } finally {
    check.$client.close();
  }
});
it("validates decisions before contacting a provider and fails clearly for missing TMDB configuration", () => {
  const choices = join(dir, "decisions.json");
  const args = ["--episodes", file, "--data-dir", data, "--resolutions", choices, "--apply"];
  writeFileSync(choices, '[{"action":"ignore","key":"stale"}]');
  expect(run(...args).stderr).toContain("Unknown or duplicate");
  const key = JSON.stringify(["myepisodes", "Ink", 1]);
  writeFileSync(
    choices,
    JSON.stringify([{ action: "match", key, showId: 123, season: 1, episodeOffset: 0 }]),
  );
  const result = run(...args);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("TMDB_API_TOKEN");
  expect(readdirSync(dir).sort()).toEqual(["decisions.json", "episodes.csv"]);
  expect(run("--search", "Ink").stderr).toContain("TMDB_API_TOKEN");
});
