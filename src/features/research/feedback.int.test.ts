import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDatabase } from "../../db/client";
import { bindingPath } from "./binding";
import { changeResearch, record, researchStatus } from "./store.server";
import { recordShortcutObservation, startShortcutObservation } from "./shortcuts.server";
import { readReportEvents } from "./report-events.server";
import { feedbackPreview } from "./feedback";
import { feedbackIncidents, stillAvailable } from "./feedback.server";

let dir: string;
let db: ReturnType<typeof openDatabase>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  dir = mkdtempSync(join(tmpdir(), "feedback-"));
  db = openDatabase(dir);
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
});

function start(interactions = false, archive = false) {
  return changeResearch(
    {
      action: "start",
      revision: researchStatus(db).revision,
      days: 90,
      interactions,
      archive,
      shortcutDiagnostics: true,
    },
    db,
  );
}
function lookup() {
  return recordShortcutObservation(
    startShortcutObservation(db),
    {
      showId: 910001,
      season: 910002,
      episode: 910003,
      destination: "series",
      evidence: {
        method: "title",
        reads: 3,
        aliasTried: true,
        selectorTried: false,
        episodeLink: false,
        seriesConfirmed: true,
        episodeConfirmed: false,
        reason: "unverified-episode",
      },
    },
    db,
  );
}
function selectedLookup() {
  expect(lookup()).toBe(true);
  const [selected] = feedbackIncidents("shortcut", db);
  if (!selected) throw Error("Expected a permitted lookup");
  return selected;
}
it("keeps source details out of one selected report and checks reviewed data again", () => {
  expect(feedbackIncidents("shortcut", db)).toEqual([]);
  start();
  expect(feedbackIncidents("shortcut", db)).toEqual([]);
  const incident = selectedLookup();
  expect(incident.diagnostics).toEqual({
    kind: "shortcut",
    method: "title",
    aliasTried: true,
    selectorTried: false,
    seriesConfirmed: true,
    episodeConfirmed: false,
    destination: "series",
    reason: "unverified-episode",
  });
  const data = feedbackPreview(
    { issue: "shortcut", expected: "Episode", actual: "Series page", comment: "" },
    incident,
    false,
  );
  expect(data).not.toMatch(/91000|reads|Link|season|token|label|interval/);
  expect(stillAvailable("shortcut", incident, db)).toBe(true);
  expect(stillAvailable("listing", incident, db)).toBe(false);
  const changed = {
    ...incident,
    diagnostics: { ...incident.diagnostics, reason: "timeout" as const },
  };
  expect(stillAvailable("shortcut", changed, db)).toBe(false);
  db.$client.exec(
    "DELETE FROM kv WHERE key GLOB 'research/event/*' AND value ->> '$.payload.kind' = 'shortcut'",
  );
  expect(readReportEvents(db)?.gaps).toBe(1);
  expect(stillAvailable("shortcut", incident, db)).toBe(false);
});
it("hides indistinguishable choices on a shared installation", () => {
  start();
  const incident = selectedLookup();
  lookup();
  expect(feedbackIncidents("shortcut", db)).toEqual([]);
  expect(stillAvailable("shortcut", incident, db)).toBe(false);
});
it("uses only observations following the active grant even in one millisecond", () => {
  start();
  const old = selectedLookup();
  const toggle = (shortcutDiagnostics: boolean) =>
    changeResearch(
      { action: "shortcuts", revision: researchStatus(db).revision, shortcutDiagnostics },
      db,
    );
  toggle(false);
  expect(stillAvailable("shortcut", old, db)).toBe(false);
  toggle(true);
  expect(feedbackIncidents("shortcut", db)).toEqual([]);
  const next = selectedLookup();
  expect(next.token).not.toBe(old.token);
  expect(stillAvailable("shortcut", old, db)).toBe(false);
});
it.each(["stop", "delete", "expire", "restore", "clock rollback"] as const)(
  "invalidates the reviewed incident on %s",
  (action) => {
    start();
    const incident = selectedLookup();
    if (action === "expire") vi.setSystemTime(Date.now() + 90 * 86400000);
    else if (action === "restore") rmSync(bindingPath(dir));
    else if (action === "clock rollback") vi.setSystemTime(Date.now() - 1);
    else changeResearch({ action, revision: researchStatus(db).revision }, db);
    expect(stillAvailable("shortcut", incident, db)).toBe(false);
    if (action === "stop") start();
    expect(feedbackIncidents("shortcut", db)).toEqual([]);
  },
);

it("matches listings only, with enabled navigation and media consent", () => {
  start(true);
  const lookup = () =>
    record(
      "interactions",
      () => ({
        kind: "streaming",
        tmdbId: 910001,
        observation: {
          action: "listings",
          scope: "season",
          outcome: "error",
          subscriptionMatch: null,
        },
      }),
      undefined,
      db,
    );
  expect(lookup()).toBe(true);
  expect(
    record(
      "interactions",
      () => ({ kind: "streaming", tmdbId: 910002, observation: { action: "open" } }),
      undefined,
      db,
    ),
  ).toBe(true);
  expect(feedbackIncidents("listing", db).map((i) => i.diagnostics)).toEqual([
    { kind: "listing", scope: "season", outcome: "error", subscriptionMatch: null },
  ]);
  expect(feedbackIncidents("general", db)).toEqual([]);
  expect(feedbackIncidents("progress", db)).toEqual([]);
  vi.setSystemTime(Date.now() + 30000);
  lookup();
  expect(feedbackIncidents("listing", db)).toHaveLength(2);
  db.$client.exec(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].interactions',json('false')) WHERE key='research/control'",
  );
  expect(feedbackIncidents("listing", db)).toEqual([]);
});

it("reduces an Undo to operation and change, omitting IDs, totals, and dates", () => {
  start();
  const date = "2026-01-01";
  expect(
    record(
      "library",
      () => ({
        kind: "tracking",
        tmdbId: 910001,
        addedAt: date,
        actionAt: Date.now(),
        gesture: "undo",
        changes: [
          {
            episodeId: 910002,
            seasonNumber: 910003,
            episodeNumber: 910004,
            active: true,
            airDate: date,
            runtime: null,
            before: { source: "manual", revision: date, watched: true },
            after: null,
          },
        ],
        priorStatus: null,
        currentStatus: null,
        priorWatches: 910005,
        watched: 910004,
        regular: 910005,
        aired: 910005,
        backlog: 1,
        latestAirDate: date,
        ended: false,
        seasons: [],
      }),
      undefined,
      db,
    ),
  ).toBe(true);
  expect(feedbackIncidents("progress", db).map((i) => i.diagnostics)).toEqual([
    { kind: "progress", operation: "undo", marks: "removed" },
  ]);
});

it("keeps ranking and exposure choices separate and obeys archive scope on interactions", () => {
  start(true, true);
  const issue = "00000000-0000-4000-8000-000000000001";
  expect(
    record(
      "seasonal",
      () => ({
        kind: "ranking",
        issue,
        edition: null,
        cutoff: Date.now(),
        year: 2026,
        quarter: "WINTER",
        build: "private-label",
        policy: 2,
        catalog: [],
        weights: [],
        context: [],
        preferences: [[910002, 0.98]],
        pool: [],
        stale: [],
        local: [],
        slots: [],
        generated: [],
        ranking: "unavailable",
        served: "local",
        picks: [],
        sequels: [],
        upcoming: [],
        attempt: null,
      }),
      undefined,
      db,
    ),
  ).toBe(true);
  const card = {
    tmdbId: 910004,
    animeId: 910005,
    wildcard: false,
    position: 1,
    publishedPosition: 1,
    lead: false,
  };
  expect(
    record(
      "interactions",
      () => ({
        kind: "exposure",
        issue,
        section: "archive",
        observation: { ...card, type: "preview" },
      }),
      undefined,
      db,
    ),
  ).toBe(true);
  expect(
    record(
      "seasonal",
      () => ({
        kind: "exposure",
        issue,
        section: "picks",
        observation: {
          ...card,
          type: "dwell",
          localFill: true,
          categoryOnly: true,
          spread: { theme: "Action", page: 1 },
        },
      }),
      undefined,
      db,
    ),
  ).toBe(true);
  const diagnostics = () => feedbackIncidents("recommendation", db).map((i) => i.diagnostics);
  expect(diagnostics()).toHaveLength(3);
  db.$client.exec(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].archive',json('false')) WHERE key='research/control'",
  );
  expect(diagnostics()).toEqual(
    expect.arrayContaining([
      { kind: "recommendation", ranking: "unavailable", served: "local", fallback: "unavailable" },
      { kind: "recommendation", categorySupplement: true, localFill: true },
    ]),
  );
  expect(diagnostics()).toHaveLength(2);
});

it("rejects conflicting consent fields", () => {
  start();
  const incident = selectedLookup();
  db.$client.exec(
    `UPDATE kv SET value=replace(value,'"until":null','"until":0,"until":null') WHERE key='research/control'`,
  );
  expect(stillAvailable("shortcut", incident, db)).toBe(false);
});

it("omits malformed records and counts a gap", () => {
  start();
  const incident = selectedLookup();
  db.$client.exec(
    `UPDATE kv SET value='{' WHERE key GLOB 'research/event/*' AND value ->> '$.payload.kind'='shortcut'`,
  );
  expect(stillAvailable("shortcut", incident, db)).toBe(false);
  expect(readReportEvents(db)?.gaps).toBe(1);
});
