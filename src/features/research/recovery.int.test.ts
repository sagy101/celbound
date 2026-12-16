import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDatabase } from "../../db/client";
import { bindingPath } from "./binding";
import { changeResearch, interval, record, researchStatus, sweepResearch } from "./store.server";

let dir: string;
let db: ReturnType<typeof openDatabase>;
const action = { kind: "actions", action: "dismiss", tmdbId: 3, animeId: 4 } as const;
const start = (revision: number) =>
  changeResearch({ action: "start", revision, days: 90, archive: false, interactions: false }, db);
const add = () => record("library", () => action, undefined, db);
const count = () =>
  db.$client.prepare("SELECT count(*) FROM kv WHERE key GLOB 'research/event/*'").pluck().get();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "consent-recovery-"));
  db = openDatabase(dir);
});
afterEach(() => {
  vi.useRealTimers();
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

it.each(["database", "paired files", "unenrolled"])(
  "rejects a delayed Start after restoring %s",
  async (mode) => {
    const old = join(dir, "old");
    if (mode === "unenrolled") await db.$client.backup(old);
    start(0);
    add();
    if (mode !== "unenrolled") await db.$client.backup(old);
    if (mode === "paired files") copyFileSync(bindingPath(dir), join(dir, "old-marker"));
    const stale = changeResearch({ action: "stop", revision: 1 }, db).revision;
    changeResearch({ action: "delete", revision: stale }, db);
    db.$client.close();
    copyFileSync(old, join(dir, "tracktv.sqlite"));
    if (mode === "paired files") copyFileSync(join(dir, "old-marker"), bindingPath(dir));
    db = openDatabase(dir);
    sweepResearch(db);
    expect(researchStatus(db)).toMatchObject({ active: false, count: 0 });
    expect(() => start(mode === "unenrolled" ? 0 : stale)).toThrow(/changed/);
    add();
    expect(count()).toBe(0);
  },
);

it.each(["{", "{}"])("keeps deletion available after a damaged event %s", (value) => {
  start(0);
  add();
  db.$client.prepare("UPDATE kv SET value=? WHERE key GLOB 'research/event/*'").run(value);
  expect(researchStatus(db)).toMatchObject({ gaps: 1, count: 0 });
  expect(changeResearch({ action: "delete", revision: 1 }, db)).toMatchObject({
    gaps: 0,
    active: false,
  });
});

it("rejects an event stamped at expiry even if assembly began earlier", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { expiresAt } = start(0);
  if (expiresAt === null) throw Error("Missing expiry");
  vi.setSystemTime(expiresAt - 1);
  record(
    "library",
    () => {
      vi.setSystemTime(expiresAt);
      return action;
    },
    undefined,
    db,
  );
  expect(interval("library", db)).toBeNull();
  expect(count()).toBe(0);
});

it.each(["{", "{}"])("resets invalid consent %s without losing ordinary preferences", (value) => {
  start(0);
  add();
  db.$client.prepare("INSERT INTO kv VALUES (?, ?)").run("library:vote:3", "positive");
  db.$client.prepare("UPDATE kv SET value=? WHERE key='research/control'").run(value);
  const status = researchStatus(db);
  expect(status).toMatchObject({ active: false, count: 0 });
  expect(() => start(0)).toThrow(/changed/);
  expect(changeResearch({ action: "delete", revision: status.revision }, db).active).toBe(false);
  expect(db.$client.prepare("SELECT value FROM kv WHERE key='library:vote:3'").pluck().get()).toBe(
    "positive",
  );
});

it.each(["bad-time", 9e15, -1, null])("rejects malformed retained event time %s", (value) => {
  start(0);
  add();
  db.$client
    .prepare("UPDATE kv SET value=json_set(value,'$.at',?) WHERE key GLOB 'research/event/*'")
    .run(value);
  expect(researchStatus(db)).toMatchObject({ lastAt: null, gaps: 1, count: 0 });
  expect(changeResearch({ action: "delete", revision: 1 }, db).active).toBe(false);
});

it("turns off when stored consent extends beyond the supported date range", () => {
  start(0);
  db.$client.exec(`UPDATE kv SET value=json_set(value,
    '$.intervals[0].since',8700000000000000,
    '$.intervals[0].expiresAt',8700007776000000) WHERE key='research/control'`);
  expect(researchStatus(db)).toMatchObject({ active: false, expiresAt: null });
});

it("can delete even when a damaged revision exhausted the safe integers", () => {
  start(0);
  db.$client
    .prepare("UPDATE kv SET value=json_set(value,'$.revision',?) WHERE key='research/control'")
    .run(Number.MAX_SAFE_INTEGER);
  const current = researchStatus(db);
  const result = changeResearch({ action: "delete", revision: current.revision }, db);
  expect(result.active).toBe(false);
  expect(result.revision).not.toBe(current.revision);
});
