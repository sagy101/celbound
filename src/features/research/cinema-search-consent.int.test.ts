import { rmSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { bindingPath } from "./binding";
import { cinemaPrefix, cinemaSearchKey } from "./cinema-consent";
import type { Payload } from "./events";
import { researchChange } from "./model";
import {
  changeResearch,
  cinemaSearchInterval,
  interval,
  record,
  researchStatus,
} from "./store.server";

const dir = setupSuiteDatabase("cinema-search-consent-");
const enrollment = {
  action: "start",
  archive: false,
  interactions: false,
  days: 90,
  cinema: true,
} as const;
const search = (): Payload => ({
  kind: "cinema-search",
  tmdbId: 1,
  episodeId: 2,
  season: 1,
  episode: 2,
  intent: "episode",
  outcome: "empty",
  total: 0,
  accepted: 0,
  candidates: [],
});

function start(cinemaSearch?: boolean) {
  const revision = researchStatus().revision;
  const settings = { ...enrollment, revision };
  return changeResearch(cinemaSearch === undefined ? settings : { ...settings, cinemaSearch });
}
function grants() {
  return getDatabase()
    .$client.prepare("SELECT key FROM kv WHERE key GLOB 'research/cinema*' ORDER BY key")
    .pluck()
    .all();
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("CELBOUND_CINEMA", "1");
});
afterEach(() => {
  changeResearch({ action: "delete", revision: researchStatus().revision });
  vi.useRealTimers();
});

it("requires playback consent to opt in to Cinema searches", () => {
  const input = { ...enrollment, revision: 0, cinemaSearch: true };
  for (const cinema of [false, undefined])
    expect(researchChange.safeParse({ ...input, cinema }).success).toBe(false);
  expect(researchChange.safeParse(input).success).toBe(true);
  expect(researchChange.safeParse({ ...input, cinema: false, cinemaSearch: false }).success).toBe(
    true,
  );
});

it.each([undefined, false])(
  "keeps playback-only enrollment separate with search set to %s",
  (enabled) => {
    const state = start(enabled);
    const id = interval("cinema");
    if (!id) throw Error("Missing playback consent");
    expect(state.cinemaSearch).toBeUndefined();
    expect(cinemaSearchInterval()).toBeNull();
    expect(grants()).toEqual([cinemaPrefix + id]);
    record("cinema", search, id);
    expect(researchStatus()).toMatchObject({ count: 0, gaps: 0, cinema: true });
  },
);

it("binds searches to one explicit period through stop, restart and deletion", () => {
  const state = start(true);
  const id = cinemaSearchInterval();
  if (!id) throw Error("Missing search consent");
  expect(id).toBe(interval("cinema"));
  expect(state).toMatchObject({ cinema: true, cinemaSearch: true });
  expect(researchStatus().cinemaSearch).toBe(true);
  expect(grants()).toEqual(["research/cinema-search-v1/" + id, cinemaPrefix + id]);
  const raw = getDatabase()
    .$client.prepare("SELECT value FROM kv WHERE key='research/control'")
    .pluck()
    .get();
  expect(raw).not.toContain("cinema");
  record("cinema", search);
  record("cinema", search, null);
  record("library", search, id);
  expect(record("cinema", search, id)).toBe(true);
  changeResearch({ action: "stop", revision: state.revision });
  expect(cinemaSearchInterval()).toBeNull();
  expect(researchStatus().cinemaSearch).toBeUndefined();
  record("cinema", search, id);
  const second = start(true);
  expect(cinemaSearchInterval()).toBeTruthy();
  expect(cinemaSearchInterval()).not.toBe(id);
  record("cinema", search, id);
  expect(researchStatus()).toMatchObject({ count: 1, gaps: 0 });
  changeResearch({ action: "delete", revision: second.revision });
  expect(grants()).toEqual([]);
  expect(researchStatus().count).toBe(0);
  expect(cinemaSearchInterval()).toBeNull();
});

it("retains a stopped grant without applying it to later playback consent", () => {
  const state = start(true);
  const id = cinemaSearchInterval();
  if (!id) throw Error("Missing search consent");
  changeResearch({ action: "stop", revision: state.revision });
  start();
  expect(grants()).toContain(cinemaSearchKey(id));
  expect(cinemaSearchInterval()).toBeNull();
  record("cinema", search, interval("cinema"));
  expect(researchStatus()).toMatchObject({ count: 0, gaps: 0, cinema: true });
});

it("preserves explicit search grants and events across a legacy playback sweep", () => {
  const state = start(true);
  const stopped = cinemaSearchInterval();
  if (!stopped) throw Error("Missing search consent");
  expect(record("cinema", search, stopped)).toBe(true);
  changeResearch({ action: "stop", revision: state.revision });
  start(true);
  const active = cinemaSearchInterval();
  if (!active) throw Error("Missing search consent");
  expect(record("cinema", search, active)).toBe(true);

  // A playback-only release keeps exact playback keys and events from known periods.
  getDatabase()
    .$client.prepare(
      "DELETE FROM kv WHERE key GLOB ? AND key NOT IN (SELECT value FROM json_each(?))",
    )
    .run("research/cinema/*", JSON.stringify([cinemaPrefix + stopped, cinemaPrefix + active]));

  expect(researchStatus()).toMatchObject({ count: 2, gaps: 0, cinemaSearch: true });
  expect(grants()).toContain(cinemaSearchKey(stopped));
  expect(cinemaSearchInterval()).toBe(active);
  expect(record("cinema", search, stopped)).toBeUndefined();
  expect(record("cinema", search, active)).toBe(true);
});

it.each(["playback", "search", "missing search", "disabled"])(
  "rechecks both grants before writing after %s",
  (change) => {
    start(true);
    const id = cinemaSearchInterval();
    if (!id) throw Error("Missing search consent");
    const db = getDatabase().$client;
    if (change === "disabled") vi.stubEnv("CELBOUND_CINEMA", "");
    else if (change === "missing search")
      db.prepare("DELETE FROM kv WHERE key=?").run(cinemaSearchKey(id));
    else
      db.prepare("UPDATE kv SET value='0' WHERE key=?").run(
        change === "search" ? cinemaSearchKey(id) : cinemaPrefix + id,
      );
    record("cinema", search, id);
    expect(cinemaSearchInterval()).toBeNull();
    const status = researchStatus();
    expect(status).toMatchObject({ count: 0, gaps: 0 });
    if (change !== "disabled") expect(status.cinemaSearch).toBeUndefined();
    if (change === "missing search" || change === "search") expect(interval("cinema")).toBe(id);
  },
);

it.each(["binding", "binding and control"])("removes orphan grants after losing %s", (missing) => {
  start(true);
  expect(record("cinema", search, cinemaSearchInterval())).toBe(true);
  rmSync(bindingPath(dir));
  if (missing === "binding and control")
    getDatabase().$client.exec("DELETE FROM kv WHERE key='research/control'");
  expect(researchStatus()).toMatchObject({ active: false, count: 0 });
  expect(grants()).toEqual([]);
});

it("sweeps search grants for unknown periods without revoking current consent", () => {
  start(true);
  const id = cinemaSearchInterval();
  if (!id) throw Error("Missing search consent");
  const orphan = cinemaSearchKey(crypto.randomUUID());
  getDatabase().$client.prepare("INSERT INTO kv VALUES(?, '1')").run(orphan);
  expect(researchStatus().cinemaSearch).toBe(true);
  expect(grants()).not.toContain(orphan);
  expect(cinemaSearchInterval()).toBe(id);
});

it("expires both grants and any retained search records together", () => {
  start(true);
  const id = cinemaSearchInterval();
  expect(record("cinema", search, id)).toBe(true);
  vi.setSystemTime(Date.now() + 90 * 86400000);
  expect(cinemaSearchInterval()).toBeNull();
  expect(record("cinema", search, id)).toBeUndefined();
  expect(researchStatus()).toMatchObject({ active: false, count: 0, gaps: 0 });
  expect(grants()).toEqual([]);
});
