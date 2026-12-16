import { researchControl } from "./model";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDatabase } from "../../db/client";
import { changeResearch, researchStatus, interval, record } from "./store.server";

let dir: string;
let db: ReturnType<typeof openDatabase>;
const action = { kind: "actions", action: "dismiss", tmdbId: 3, animeId: 4 } as const;
const start = (revision = 0, days: 90 | 180 = 90) =>
  changeResearch({ action: "start", revision, archive: false, interactions: false, days }, db);
const count = () =>
  db.$client.prepare("SELECT count(*) FROM kv WHERE key GLOB 'research/event/*'").pluck().get();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  dir = mkdtempSync(join(tmpdir(), "research-"));
  db = openDatabase(dir);
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
it("leaves no trace when off even on legacy deployments", () => {
  vi.stubEnv("DISCOVER_MEASUREMENT", "1");
  const files = readdirSync(dir);
  const changes = db.$client.prepare("select total_changes()").pluck();
  const before = changes.get();
  const make = vi.fn(() => action);
  record("library", make, undefined, db);
  expect(make).not.toHaveBeenCalled();
  expect(researchStatus(db).active).toBe(false);
  expect(readdirSync(dir)).toEqual(files);
  expect(changes.get()).toEqual(before);
});
it("blocks late results through withdrawal, restart and re-enrollment", () => {
  const pending = interval("library", db);
  start();
  const current = interval("library", db);
  expect(current).toBeTruthy();
  expect(interval("archive", db)).toBeNull();
  expect(interval("interactions", db)).toBeNull();
  record("library", () => action, pending, db);
  expect(count()).toBe(0);
  record("library", () => action, current, db);
  db.$client.close();
  db = openDatabase(dir);
  expect(interval("library", db)).toBe(current);
  changeResearch({ action: "stop", revision: 1 }, db);
  expect(() => start(1)).toThrow(/changed/);
  start(2, 180);
  record("library", () => action, current, db);
  expect(count()).toBe(1);
  vi.setSystemTime(Date.now() + 90 * 86400000);
  expect(researchStatus(db)).toMatchObject({ count: 0, active: true });
  vi.setSystemTime(Date.now() + 90 * 86400000);
  expect(interval("library", db)).toBeNull();
  expect(researchStatus(db).active).toBe(false);
});
it("restricts deletion to research and cannot resurrect it on database restore", async () => {
  db.$client.exec("insert into kv values ('show.finish/3','vote')");
  start();
  record("library", () => action, undefined, db);
  const backup = join(dir, "old");
  await db.$client.backup(backup);
  changeResearch({ action: "delete", revision: 1 }, db);
  expect(count()).toBe(0);
  db.$client.close();
  const { copyFileSync } = await import("node:fs");
  copyFileSync(backup, join(dir, "tracktv.sqlite"));
  db = openDatabase(dir);
  expect(interval("library", db)).toBeNull();
  expect(researchStatus(db).active).toBe(false);
  expect(count()).toBe(0);
  expect(db.$client.prepare("select value from kv where key='show.finish/3'").pluck().get()).toBe(
    "vote",
  );
});
it("rolls back evidence with its action and isolates failed research", () => {
  start();
  expect(() =>
    db.$client.transaction(() => {
      record("library", () => action, undefined, db);
      throw Error("action");
    })(),
  ).toThrow("action");
  expect(count()).toBe(0);
  db.$client.transaction(() => {
    db.$client.exec("insert into kv values ('watch','success')");
    record(
      "library",
      () => {
        throw Error("failed observation");
      },
      undefined,
      db,
    );
  })();
  expect(researchStatus(db)).toMatchObject({ count: 0, gaps: 1 });
  expect(db.$client.prepare("select value from kv where key='watch'").pluck().get()).toBe(
    "success",
  );
});

it("fails closed on a full directory clone, even with the marker", async () => {
  const { cpSync } = await import("node:fs");
  const clone = mkdtempSync(join(tmpdir(), "research-copy-"));
  start();
  record("library", () => action, undefined, db);
  db.$client.pragma("wal_checkpoint(TRUNCATE)");
  cpSync(dir, clone, { recursive: true });
  const other = openDatabase(clone);
  try {
    expect(interval("library", other)).toBeNull();
    expect(researchStatus(other)).toMatchObject({ active: false, count: 0 });
    expect(researchStatus(db)).toMatchObject({ active: true, count: 1 });
  } finally {
    other.$client.close();
    rmSync(clone, { recursive: true, force: true });
  }
});
it("retains just opening IDs, budgets observations and exposes partial data loss", () => {
  db.$client.exec(
    "insert into show values (3,'Title','Title','Text',null,null,'Ended',null,'[]','[]',null,'2026-01-01','2026-01-02','2026-01-03')",
  );
  const read = db.$client.prepare("select value from kv where key='research/control'").pluck();
  start();
  record("library", () => action, undefined, db);
  expect(researchControl.parse(JSON.parse(String(read.get()))).intervals[0]).toMatchObject({
    members: [3],
  });
  expect(researchControl.parse(JSON.parse(String(read.get()))).intervals[0]?.bytes).toBeGreaterThan(
    0,
  );
  expect(read.get()).not.toContain("Title");
  db.$client.exec("delete from kv where key glob 'research/event/*'");
  expect(researchStatus(db).gaps).toBe(1);
  changeResearch({ action: "delete", revision: 1 }, db);
  expect(db.$client.prepare("select name from show").pluck().get()).toBe("Title");
  expect(researchControl.parse(JSON.parse(String(read.get()))).intervals).toEqual([]);
});

it("counts overlapping follow-up windows for views in the active period only", () => {
  const day = 86400000;
  const origin = Date.UTC(2026, 1, 1);
  vi.setSystemTime(origin);
  changeResearch({ action: "start", revision: 0, archive: true, interactions: true, days: 90 }, db);
  const issue = crypto.randomUUID();
  const card = { tmdbId: 12, animeId: 11, wildcard: false };
  const placement = { ...card, position: 1, publishedPosition: 1, lead: true };
  const view = () =>
    record(
      "seasonal",
      () => ({
        kind: "exposure",
        issue,
        section: "picks",
        observation: { ...placement, type: "dwell" },
      }),
      undefined,
      db,
    );
  view();
  vi.setSystemTime(origin + 16 * day);
  view();
  vi.setSystemTime(origin + 30 * day);
  view();
  record(
    "archive",
    () => ({
      kind: "exposure",
      issue,
      section: "archive",
      observation: { ...placement, type: "action" },
    }),
    undefined,
    db,
  );
  record(
    "interactions",
    () => ({
      kind: "exposure",
      issue,
      section: "picks",
      observation: { ...placement, type: "preview" },
    }),
    undefined,
    db,
  );
  record(
    "seasonal",
    () => ({
      kind: "exposure",
      issue,
      section: "picks",
      observation: { type: "published", cards: [card] },
    }),
    undefined,
    db,
  );
  record("library", () => action, undefined, db);
  expect(researchStatus(db)).toMatchObject({ count: 7, gaps: 0, viewsUnder14: 2, viewsUnder30: 3 });
  vi.setSystemTime(origin + 30 * day - 1);
  expect(researchStatus(db)).toMatchObject({ viewsUnder14: 1, viewsUnder30: 2 });
  vi.setSystemTime(origin + 30 * day);
  expect(changeResearch({ action: "stop", revision: 1 }, db)).toMatchObject({
    count: 7,
    viewsUnder14: 0,
    viewsUnder30: 0,
  });
  expect(start(2)).toMatchObject({ count: 7, viewsUnder14: 0, viewsUnder30: 0 });
  view();
  expect(researchStatus(db)).toMatchObject({ count: 8, viewsUnder14: 1, viewsUnder30: 1 });
});
