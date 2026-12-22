import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDatabase } from "../../db/client";
import { contributionPreview, reviewedContribution } from "./contribution.server";
import { changeResearch, record, researchGap } from "./store.server";
import { recordShortcutObservation, startShortcutObservation } from "./shortcuts.server";

let dir: string;
let db: ReturnType<typeof openDatabase>;
const since = Date.UTC(2026, 0, 1);
function advance(days: number) {
  vi.setSystemTime(since + days * 86_400_000);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  advance(0);
  dir = mkdtempSync(join(tmpdir(), "contribution-"));
  db = openDatabase(dir);
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
});

function start(shortcutDiagnostics = false, revision = 0) {
  changeResearch(
    {
      action: "start",
      revision,
      archive: false,
      interactions: false,
      days: 90,
      shortcutDiagnostics,
    },
    db,
  );
}
function dismiss(count: number) {
  for (let tmdbId = 1; tmdbId <= count; tmdbId++)
    expect(
      record(
        "library",
        () => ({ kind: "actions", action: "dismiss", tmdbId, animeId: 12345678 }),
        undefined,
        db,
      ),
    ).toBe(true);
}
function ready() {
  const preview = contributionPreview(db);
  if (typeof preview === "string") throw Error(preview);
  return preview;
}

it("offers no summary when disabled, early, or all counts are suppressed", () => {
  expect(contributionPreview(db)).toBe("inactive");
  start();
  dismiss(9);
  expect(contributionPreview(db)).toBe("early");
  advance(60);
  expect(contributionPreview(db)).toBe("too-few");
});

it("rechecks the exact preview and never produces a rolling report", () => {
  start();
  dismiss(10);
  advance(60);
  const preview = ready();
  expect(preview.json).toContain('"dismissed": "10-24"');
  expect(reviewedContribution({ ...preview, json: preview.json + " " }, db)).toBeNull();
  advance(61);
  dismiss(50);
  expect(ready()).toEqual(preview);
  expect(reviewedContribution(preview, db)).toBe(preview.json);
  expect(reviewedContribution(preview, db)).toBe(preview.json);
  advance(90);
  expect(reviewedContribution(preview, db)).toBeNull();
});

it("invalidates even identical bytes after a consent change, withdrawal or restart", () => {
  start();
  dismiss(10);
  advance(60);
  const first = ready();
  changeResearch({ action: "shortcuts", shortcutDiagnostics: true, revision: first.revision }, db);
  const second = ready();
  expect(second.json).toBe(first.json);
  expect(reviewedContribution(first, db)).toBeNull();
  const stop = changeResearch({ action: "stop", revision: second.revision }, db);
  expect(reviewedContribution(second, db)).toBeNull();
  start(false, stop.revision);
  advance(120);
  expect(contributionPreview(db)).toBe("too-few");
  expect(reviewedContribution(second, db)).toBeNull();
});

it.each(["gap", "legacy", "deleted", "partial"])("refuses %s research at download", (cause) => {
  start();
  dismiss(11);
  advance(60);
  const preview = ready();
  if (cause === "gap") researchGap(db);
  if (cause === "legacy")
    db.$client.exec(
      "UPDATE kv SET value=json_remove(value,'$.intervals[0].members') WHERE key='research/control'",
    );
  if (cause === "deleted") changeResearch({ action: "delete", revision: preview.revision }, db);
  if (cause === "partial")
    db.$client.exec(
      "DELETE FROM kv WHERE key = (SELECT key FROM kv WHERE key GLOB 'research/event/*' LIMIT 1)",
    );
  expect(contributionPreview(db)).toBe(cause === "deleted" ? "inactive" : "incomplete");
  expect(reviewedContribution(preview, db)).toBeNull();
});

it("drops shortcut evidence when its grant is withdrawn and renewed", () => {
  start(true);
  const grant = startShortcutObservation(db);
  for (let showId = 1; showId <= 10; showId++)
    expect(
      recordShortcutObservation(
        grant,
        {
          showId,
          season: 3,
          episode: 4,
          destination: "episode",
          evidence: {
            method: "episode",
            reads: 2,
            aliasTried: false,
            episodeLink: true,
            selectorTried: false,
            seriesConfirmed: false,
            episodeConfirmed: true,
            reason: "episode",
          },
        },
        db,
      ),
    ).toBe(true);
  advance(60);
  const preview = ready();
  expect(preview.json).toContain('"verifiedEpisodePage": "10-24"');
  const stop = changeResearch(
    { action: "shortcuts", revision: preview.revision, shortcutDiagnostics: false },
    db,
  );
  changeResearch({ action: "shortcuts", revision: stop.revision, shortcutDiagnostics: true }, db);
  expect(reviewedContribution(preview, db)).toBeNull();
  expect(contributionPreview(db)).toBe("too-few");
});
