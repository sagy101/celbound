import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDatabase } from "../../db/client";
import { researchEvent } from "./events";
import { bindingPath } from "./binding";
import { researchControl } from "./model";
import {
  changeResearch,
  interval,
  pendingShortcutReview,
  record,
  researchStatus,
  sweepResearch,
} from "./store.server";
import { recordShortcutObservation, startShortcutObservation } from "./shortcuts.server";

let dir: string;
let db: ReturnType<typeof openDatabase>;
const example = {
  showId: 42,
  season: 2,
  episode: 3,
  destination: "episode",
  evidence: {
    method: "title",
    reads: 3,
    aliasTried: false,
    episodeLink: true,
    selectorTried: false,
    seriesConfirmed: true,
    episodeConfirmed: true,
    reason: "episode",
  },
} as const;
function start(shortcutDiagnostics?: boolean, revision = 0) {
  return changeResearch(
    {
      action: "start",
      revision,
      archive: true,
      interactions: false,
      days: 90,
      shortcutDiagnostics,
    },
    db,
  );
}
function decide(shortcutDiagnostics: boolean, revision: number) {
  return changeResearch({ action: "shortcuts", revision, shortcutDiagnostics }, db);
}
function grant() {
  const token = startShortcutObservation(db);
  if (!token) throw Error("Missing shortcut consent");
  return token;
}
function rows() {
  return db.$client
    .prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all()
    .map(({ value }) => researchEvent.parse(JSON.parse(value)).payload);
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  dir = mkdtempSync(join(tmpdir(), "shortcut-consent-"));
  db = openDatabase(dir);
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
});

it("never assumes an older enrollment granted shortcut diagnostics", () => {
  expect(startShortcutObservation(db)).toBeNull();
  expect(() => decide(true, 0)).toThrow(/changed/);
  const legacy = start();
  expect(legacy).toMatchObject({ shortcutReviewPending: true, shortcutDiagnostics: false });
  const before = interval("library", db);
  const declined = decide(false, legacy.revision);
  expect(declined).toMatchObject({
    shortcutReviewPending: false,
    shortcutDiagnostics: false,
    count: 0,
  });
  expect(() => decide(true, legacy.revision)).toThrow(/changed/);
  db.$client.close();
  db = openDatabase(dir);
  expect(researchStatus(db).shortcutReviewPending).toBe(false);
  expect(startShortcutObservation(db)).toBeNull();
  record("library", () => ({ kind: "shortcut", ...example }), before, db);
  expect(rows()).toEqual([]);
  vi.setSystemTime(Date.now() + 1500);
  const enabled = decide(true, declined.revision);
  expect(enabled).toMatchObject({
    shortcutDiagnostics: true,
    shortcutReviewPending: false,
    since: legacy.since,
    expiresAt: legacy.expiresAt,
    archive: true,
    interactions: false,
  });
  expect(interval("library", db)).toEqual(before);
  recordShortcutObservation(grant(), example, db);
  expect(rows()).toEqual([
    { kind: "shortcut-consent", enabled: true },
    { kind: "shortcut", ...example },
  ]);
});

it("remembers an explicit no without changing the legacy research control", () => {
  const off = start(false);
  expect(off).toMatchObject({ shortcutDiagnostics: false, shortcutReviewPending: false });
  expect(startShortcutObservation(db)).toBeNull();
  const value = db.$client
    .prepare("SELECT value FROM kv WHERE key='research/control'")
    .pluck()
    .get();
  expect(researchControl.parse(JSON.parse(String(value))).intervals).toHaveLength(1);
  expect(value).not.toContain("shortcut");
  expect(rows()).toEqual([]);
});

it("rejects pending results after a same-millisecond decline, new grant, stop and reenrollment", () => {
  const on = start(true);
  const first = grant();
  const off = decide(false, on.revision);
  recordShortcutObservation(first, example, db);
  expect(startShortcutObservation(db)).toBeNull();
  const again = decide(true, off.revision);
  recordShortcutObservation(first, example, db);
  const second = grant();
  expect(second).not.toBe(first);
  db.$client.close();
  db = openDatabase(dir);
  expect(grant()).toBe(second);
  const stop = changeResearch({ action: "stop", revision: again.revision }, db);
  recordShortcutObservation(second, example, db);
  expect(startShortcutObservation(db)).toBeNull();
  expect(stop.shortcutReviewPending).toBe(false);
  start(true, stop.revision);
  recordShortcutObservation(second, example, db);
  expect(rows()).toEqual(
    [true, false, true, true].map((enabled) => ({ kind: "shortcut-consent", enabled })),
  );
});

it.each(["expiry", "delete", "restore"])("clears shortcut decisions and evidence on %s", (mode) => {
  const on = start(true);
  const pending = grant();
  recordShortcutObservation(pending, example, db);
  expect(rows()).toHaveLength(2);
  if (mode === "expiry") vi.setSystemTime(Date.now() + 90 * 86400000);
  if (mode === "delete") changeResearch({ action: "delete", revision: on.revision }, db);
  if (mode === "restore") rmSync(bindingPath(dir));
  expect(startShortcutObservation(db)).toBeNull();
  recordShortcutObservation(pending, example, db);
  sweepResearch(db);
  expect(rows()).toEqual([]);
  expect(
    db.$client
      .prepare("SELECT key FROM kv WHERE key GLOB 'research/*' AND key != 'research/control'")
      .all(),
  ).toEqual([]);
});

it("does not accept a damaged decision or a result arriving after its loss", () => {
  start(true);
  const pending = grant();
  db.$client.exec("UPDATE kv SET value='{' WHERE key GLOB 'research/event/*'");
  expect(startShortcutObservation(db)).toBeNull();
  recordShortcutObservation(pending, example, db);
  expect(researchStatus(db)).toMatchObject({
    count: 0,
    shortcutDiagnostics: false,
    shortcutReviewPending: true,
  });
});

it("keeps only validated fields and accepts a series-only fallback", () => {
  start(true);
  const pending = grant();
  const withLink = { ...example, href: "private" };
  const withName = { ...example, evidence: { ...example.evidence, title: "private" } };
  const missingEpisode = { ...example, episode: undefined };
  for (const bad of [withLink, withName, missingEpisode])
    recordShortcutObservation(pending, bad, db);
  const series = {
    showId: 42,
    destination: "series",
    evidence: {
      ...example.evidence,
      episodeConfirmed: false,
      episodeLink: false,
      reason: "series",
    },
  } as const;
  recordShortcutObservation(pending, series, db);
  expect(rows()).toEqual([
    { kind: "shortcut-consent", enabled: true },
    { kind: "shortcut", ...series },
  ]);
  expect(researchStatus(db).gaps).toBe(3);
});

it("only prompts the current active unreviewed installation without sweeping it", () => {
  const pending = () => pendingShortcutReview(db);
  expect(pending()).toBeNull();
  const legacy = start();
  const changes = db.$client.prepare("SELECT total_changes()").pluck();
  const prior = changes.get();
  expect(pending()).toBe(legacy.revision);
  expect(changes.get()).toBe(prior);
  const decision = decide(false, legacy.revision);
  expect(pending()).toBeNull();
  const stop = changeResearch({ action: "stop", revision: decision.revision }, db);
  expect(pending()).toBeNull();
  const next = start(undefined, stop.revision);
  expect(pending()).toBe(next.revision);
  vi.setSystemTime(Date.now() + 90 * 86400000);
  expect(pending()).toBeNull();
  vi.setSystemTime(next.since ?? 0);
  rmSync(bindingPath(dir));
  expect(pending()).toBeNull();
});

it("still accepts withdrawal when the period has reached its storage limit", () => {
  const status = start(true);
  const pending = grant();
  db.$client.exec(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].bytes',134217728) WHERE key='research/control'",
  );
  expect(decide(false, status.revision)).toMatchObject({
    shortcutDiagnostics: false,
    active: true,
    gaps: 1,
  });
  expect(startShortcutObservation(db)).toBeNull();
  recordShortcutObservation(pending, example, db);
  expect(rows()).toHaveLength(1);
});

it("skips the optional startup prompt if the consent record is unreadable", () => {
  start();
  db.$client.exec("UPDATE kv SET value='{' WHERE key='research/control'");
  expect(pendingShortcutReview(db)).toBeNull();
});

it("drops an observation started without permission even while legacy review is pending", () => {
  start();
  const noGrant = startShortcutObservation(db);
  expect(noGrant).toBeNull();
  recordShortcutObservation(noGrant, example, db);
  expect(rows()).toEqual([]);
});

it("rejects conflicting flags in a malformed grant", () => {
  start(true);
  const pending = grant();
  db.$client.exec(
    `UPDATE kv SET value=replace(value,'"enabled":true','"enabled":false,"enabled":true') WHERE key GLOB 'research/event/*'`,
  );
  expect(startShortcutObservation(db)).toBeNull();
  recordShortcutObservation(pending, example, db);
  expect(researchStatus(db).count).toBe(1);
});

it("distinguishes an unreadable review from a settled permission", () => {
  db.$client.exec("ALTER TABLE kv RENAME TO temporarily_unavailable");
  expect(pendingShortcutReview(db)).toBe("unavailable");
});
