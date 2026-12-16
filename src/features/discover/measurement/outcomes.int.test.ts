import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { outcomes } from "./outcomes";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { changeResearch } from "../../research/store.server";
import { openDatabase } from "../../../db/client";
import { episodes, kv, shows, watchStates } from "../../../db/schema";
import type { Ranking } from "../types";
import { recordView, registerIssue } from "./exposure";

const day = 86400000;
const asOf = Date.UTC(2025, 4, 26, 12);
const iso = (at: number) => new Date(at).toISOString();
const roots: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function fixture() {
  vi.useFakeTimers({ toFake: ["Date"], now: asOf - 91 * day });
  const root = mkdtempSync(join(tmpdir(), "outcomes ?-"));
  roots.push(root);
  const db = openDatabase(root);
  changeResearch(
    { action: "start", revision: 0, archive: true, interactions: false, days: 180 },
    db,
  );
  const path = join(root, "tracktv.sqlite");
  const close = () => {
    db.$client.close();
    chmodSync(path, 0o600);
    return path;
  };
  function view(
    tmdbId: number,
    at: number,
    ranking: Ranking | "archive" = "local",
    position = 1,
    lead = position === 1 && ranking !== "archive",
    published = position,
    publishedAt = at,
  ) {
    const id = tmdbId + 101;
    const earlier = Array.from({ length: published - 1 }, (_, i) => ({
      id: 2000 + i,
      tmdbId: 3000 + i,
    }));
    const issue = registerIssue(db, [...earlier, { id, tmdbId }], ranking, publishedAt);
    if (!issue) throw Error("No issue");
    recordView(db, { issue, id, position, lead, kind: "dwell" }, at);
  }
  let episodeId = 0;
  function mark(showId: number, number: number, at: number, kind = "single") {
    const changedAt = iso(at);
    db.insert(shows)
      .values({
        tmdbId: showId,
        name: "private title",
        originalName: "",
        overview: "",
        genres: [],
        networks: [],
        tmdbStatus: "Ended",
        addedAt: changedAt,
        refreshedAt: changedAt,
        lastActivityAt: changedAt,
      })
      .onConflictDoNothing()
      .run();
    episodeId++;
    db.insert(episodes)
      .values({
        tmdbId: episodeId,
        showId,
        name: "",
        seasonNumber: kind === "special" ? 0 : 1,
        episodeNumber: number,
      })
      .run();
    db.insert(watchStates)
      .values({
        episodeId,
        watched: kind !== "unwatched",
        changedAt,
        source: kind === "import" ? "import" : "manual",
      })
      .run();
    if (kind !== "bulk" && kind !== "import")
      db.insert(kv)
        .values({ key: "watch.single/" + changedAt, value: "1" })
        .run();
  }
  return { root, db, view, mark, close };
}

it.each([true, false])(
  "keeps conflicting simultaneous views out of policy credit (today first %s)",
  (todayFirst) => {
    const { view, mark, close } = fixture();
    const seen = asOf - 31 * day;
    const versions = todayFirst ? [seen, seen - day] : [seen - day, seen];
    for (const date of versions) {
      const today = date === seen;
      // Vary direct policy, fallback use and reason, displayed slot and lead.
      view(1, seen, today ? "local" : "claude", 1, true, 1, date);
      view(2, seen, today ? "claude" : "unavailable", 1, true, 1, date);
      view(3, seen, today ? "shorter" : "unavailable", 1, true, 1, date);
      view(4, seen, "claude", today ? 3 : 2, false, 3, date);
      view(5, seen, "claude", 1, today, 1, date);
      // Same displayed slot, different published ranks.
      view(6, seen, "claude", 1, true, today ? 1 : 2, date);
    }
    view(1, seen + day, "local");
    view(7, seen, "local");
    view(7, seen + day, "claude");
    mark(1, 1, seen + 1);
    mark(1, 2, seen + 2);
    const result = inspect(close());
    expect(result.coverage).toMatchObject({
      titles: 7,
      ambiguousTitles: 5,
      fallbacks: 0,
      leads: 2,
      requested: { local: 1, claude: 1 },
      served: { local: 1, claude: 1 },
      positions: [2, 0, 0, 0, 0, 0],
    });
    const all = { titles: 7, starts14: { hits: 1 }, continuation30: { hits: 1 } };
    expect(result.total).toMatchObject(all);
    expect(result.weeks).toMatchObject([all]);
    expect(result.attribution.deliveries.map((d) => d.titles)).toEqual([1, 1, 0, 0]);
    for (const method of [result.attribution.requested, result.attribution.served]) {
      for (const group of [method.local, method.claude])
        expect(group).toMatchObject({ titles: 1, starts14: { hits: 0 } });
    }
  },
);

function inspect(path: string) {
  const check = new DatabaseSync(pathToFileURL(path).href + "?immutable=1", { readOnly: true });
  try {
    return outcomes(check, asOf);
  } finally {
    check.close();
  }
}

function run(...args: string[]) {
  return spawnSync(process.execPath, ["scripts/discover-outcomes.ts", ...args], {
    encoding: "utf8",
    timeout: 10000,
    env: {},
  });
}

it("deduplicates first retained exposures, freezes mature windows and keeps a private WAL snapshot unchanged", () => {
  const { root, view, mark, close } = fixture();
  const seen = asOf - 30 * day;
  view(901234, seen, "unavailable");
  view(2, seen);
  view(3, seen + 1);
  view(901234, seen + 3 * day, "local");
  view(4, asOf - 14 * day, "claude");
  view(5, asOf - 14 * day + 1);
  mark(901234, 1, seen + 14 * day);
  mark(901234, 2, asOf);
  mark(2, 1, seen + 14 * day + 1);
  mark(3, 1, seen + 2);
  mark(3, 2, seen + 3);
  mark(4, 1, asOf - 1);
  const path = close();
  const files = readdirSync(root);
  const saved = readFileSync(path);
  // The API and standalone command must agree on the same checkpoint, even across UTC weeks.
  const first = run(path, iso(asOf));
  expect(inspect(path)).toEqual(JSON.parse(first.stdout));
  expect(first.status, first.stderr).toBe(0);
  expect(JSON.parse(first.stdout)).toMatchObject({
    source: "retained-state",
    verdict: "inconclusive",
    apiCalls: 0,
    costUsd: 0,
    coverage: {
      titles: 5,
      repeatedTitles: 1,
      changedRequests: 1,
      fallbacks: 1,
      requested: { local: 3, claude: 2 },
      served: { local: 4, claude: 1 },
      positions: [5, 0, 0, 0, 0, 0],
      leads: 5,
    },
    total: {
      starts14: { eligible: 4, hits: 3, pending: 1, rate: 0.75 },
      continuation30: { eligible: 1, hits: 1, pending: 2, rate: 1 },
    },
    weeks: [
      { week: "2025-04-21", titles: 3, starts14: { eligible: 3, hits: 2 } },
      { week: "2025-05-12", titles: 2, starts14: { eligible: 1, pending: 1 } },
    ],
  });
  expect(first.stdout).not.toMatch(
    /901234|private title|discover\/view|[a-f0-9]{64}|tracktv.sqlite/,
  );
  expect(run(path, iso(asOf)).stdout).toEqual(first.stdout);
  expect(readFileSync(path)).toEqual(saved);
  expect(readdirSync(root)).toEqual(files);
});

it("attributes both clocks to the first displayed placement, including each fallback path", () => {
  const { view, mark, close } = fixture();
  const seen = asOf - 30 * day;
  view(901234, seen, "unavailable", 2, false, 6);
  view(901234, seen + day, "claude");
  view(901234, seen + 2 * day, "local");
  view(2, seen, "shorter", 1, false);
  view(3, seen, "claude", 1, false);
  view(4, asOf - 14 * day + 1, "claude");
  view(5, asOf - 14 * day, "local", 6);
  view(6, seen, "local", 5);
  view(7, seen);
  mark(901234, 1, seen + 14 * day);
  mark(901234, 2, asOf);
  mark(3, 1, seen + 1);
  mark(4, 1, asOf - 1);
  mark(5, 1, asOf - 2);
  mark(6, 1, seen + 2, "import");
  const report = inspect(close());
  expect(JSON.stringify(report)).not.toMatch(/901234|private title|tmdbId|[a-f0-9]{64}/);
  const missing = { eligible: 0, hits: 0, rate: null };
  const miss = { eligible: 1, hits: 0, rate: 0 };
  const hit = { eligible: 1, hits: 1, rate: 1 };
  expect(report).toMatchObject({
    verdict: "inconclusive",
    coverage: { titles: 7, repeatedTitles: 1, changedRequests: 1 },
    total: {
      starts14: { eligible: 5, hits: 3, excluded: 1, pending: 1 },
      continuation30: { eligible: 2, hits: 1, pending: 1 },
    },
    attribution: {
      requested: {
        local: {
          titles: 3,
          starts14: { eligible: 2, hits: 1, excluded: 1 },
          continuation30: { ...missing, pending: 1 },
        },
        claude: {
          titles: 4,
          starts14: { eligible: 3, hits: 2, pending: 1 },
          continuation30: { eligible: 2, hits: 1, rate: 0.5 },
        },
      },
      served: {
        local: {
          titles: 5,
          starts14: { eligible: 4, hits: 2, excluded: 1 },
          continuation30: { ...hit, pending: 1 },
        },
        claude: { titles: 2, starts14: { ...hit, pending: 1 }, continuation30: miss },
      },
    },
  });
  const paths = report.attribution.deliveries;
  expect(paths).toMatchObject([
    { requested: "local", served: "local", fallback: null, titles: 3 },
    { requested: "claude", served: "claude", fallback: null, titles: 2 },
    {
      requested: "claude",
      served: "local",
      fallback: "unavailable",
      titles: 1,
      starts14: hit,
      continuation30: hit,
    },
    {
      requested: "claude",
      served: "local",
      fallback: "shorter",
      titles: 1,
      starts14: miss,
      continuation30: missing,
    },
  ]);
  for (const path of paths) {
    expect(path.placements.reduce((sum, cell) => sum + cell.titles, 0)).toBe(path.titles);
  }
  const [, direct, unavailable] = paths;
  expect(direct?.placements.find((p) => p.lead)).toMatchObject({
    position: 1,
    titles: 1,
    starts14: { ...missing, pending: 1 },
  });
  expect(direct?.placements.find((p) => p.position === 1 && !p.lead)).toMatchObject({
    titles: 1,
    starts14: hit,
    continuation30: miss,
  });
  expect(unavailable?.placements.find((p) => p.position === 2)).toMatchObject({
    lead: false,
    titles: 1,
    starts14: hit,
    continuation30: hit,
  });
  expect(unavailable?.placements.find((p) => p.position === 6)).toMatchObject({
    lead: false,
    titles: 0,
    starts14: missing,
    continuation30: missing,
  });
});

it("separates ambiguous histories, undo and bulk from distinct positive manual regular watches", () => {
  const { view, mark, db, close } = fixture();
  const seen = asOf - 31 * day;
  for (let id = 1; id <= 8; id++) view(id, seen);
  mark(1, 1, seen);
  mark(2, 1, seen + 1, "bulk");
  mark(2, 2, seen + 2);
  mark(3, 1, seen + 3, "import");
  mark(4, 1, seen + 4, "special");
  mark(4, 2, seen + 5, "unwatched");
  db.insert(kv)
    .values({ key: "watch.single/" + iso(seen + 6), value: "1" })
    .run();
  mark(5, 1, seen + 7);
  mark(5, 1, seen + 8);
  mark(6, 1, seen + 9);
  mark(6, 2, seen + 30 * day + 1);
  mark(7, 1, seen + 10);
  mark(7, 2, seen + 11, "bulk");
  db.insert(kv)
    .values({ key: "discover/add/8", value: String(seen + 12) })
    .run();
  const result = run(close(), iso(asOf));
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    total: {
      starts14: { eligible: 4, hits: 3, excluded: 4, pending: 0 },
      continuation30: { eligible: 2, hits: 0, excluded: 1, pending: 0 },
    },
  });
});

it("counts a mature absence, holds an early hit and excludes a prior library title", () => {
  const { db, view, mark, close } = fixture();
  const seen = asOf - 14 * day;
  view(1, seen);
  view(2, seen + 1);
  view(3, seen);
  mark(2, 1, seen + 3);
  mark(3, 1, seen + 4);
  db.$client.prepare("UPDATE show SET added_at = ? WHERE tmdb_id = 3").run(iso(seen - 1));
  const result = run(close(), iso(asOf));
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    total: {
      starts14: { eligible: 1, hits: 0, pending: 1, excluded: 1, rate: 0 },
      continuation30: { eligible: 0, hits: 0, pending: 0, rate: null },
    },
  });
});

it("keeps past-retention receipts out and makes an empty denominator explicit", () => {
  const { view, close } = fixture();
  view(1, asOf - 90 * day);
  const path = close();
  const result = run(path, iso(asOf));
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    coverage: { titles: 0, expired: 1 },
    total: { starts14: { rate: null }, continuation30: { rate: null } },
    weeks: [],
  });
  const missing = { titles: 0, starts14: { rate: null }, continuation30: { rate: null } };
  for (const delivery of inspect(path).attribution.deliveries) {
    expect(delivery).toMatchObject(missing);
    expect(delivery.placements.map((p) => [p.position, p.lead])).toEqual([
      [1, true],
      [1, false],
      [2, false],
      [3, false],
      [4, false],
      [5, false],
      [6, false],
    ]);
    for (const cell of delivery.placements) expect(cell).toMatchObject(missing);
  }
});

it("rejects hard links that can hide committed views in another name’s WAL", () => {
  const { root, db, view, close } = fixture();
  const path = db.$client.name;
  const alias = join(root, "alias.sqlite");
  function rejected(file: string) {
    const result = run(file, iso(asOf));
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Cannot validate the snapshot");
    expect(result.stderr).not.toContain(file);
  }
  try {
    view(1, asOf - day);
    db.$client.pragma("wal_checkpoint(TRUNCATE)");
    chmodSync(path, 0o600);
    linkSync(path, alias);
    view(2, asOf);
    rejected(alias);
  } finally {
    close();
  }
  rejected(path);
  rejected(alias);
  unlinkSync(alias);
  const result = run(path, iso(asOf));
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ coverage: { titles: 2 } });
});

it("rejects misdated, uncheckpointed or malformed input without echoing private records or paths", () => {
  const { db, view, close } = fixture();
  view(901234, asOf);
  db.insert(kv).values({ key: "discover/view/2025-05-26/1", value: "secret-name" }).run();
  const path = close();
  const cases = [run(path, iso(asOf)), run(path), run(path + "-secret-name", iso(asOf))];
  const clean = fixture();
  clean.view(1, asOf);
  const cleanPath = clean.close();
  cases.push(run(cleanPath, iso(asOf - 1)), run(cleanPath, iso(Date.UTC(2099, 1))));
  chmodSync(cleanPath, 0o644);
  cases.push(run(cleanPath, iso(asOf)));
  chmodSync(cleanPath, 0o600);
  const savedAt = new Date(asOf);
  utimesSync(cleanPath, savedAt, savedAt);
  cases.push(run(cleanPath, iso(asOf + 14 * day)));
  writeFileSync(cleanPath + "-wal", "");
  cases.push(run(cleanPath, iso(asOf)));
  for (const result of cases) {
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Cannot validate the snapshot");
    expect(result.stderr).not.toMatch(/secret-name|901234|tracktv.sqlite|discover\/view/);
  }
});

it.each([true, false])(
  "retains equal-time same-day conflicts without awarding the first writer (%s)",
  (reverse) => {
    const { view, mark, close } = fixture();
    const seen = asOf - 31 * day;
    for (const first of [reverse, !reverse]) {
      view(1, seen, first ? "local" : "claude");
      view(2, seen, first ? "unavailable" : "shorter");
      view(3, seen, "claude", first ? 1 : 2, false, 2);
      view(4, seen, "local", 1, first);
      // Identical visible results and different publication positions are not a conflict.
      view(5, seen, "claude", 1, true, first ? 1 : 2);
      // Another policy tie after a distinct first day cannot change that original credit.
      view(6, seen + day, first ? "local" : "claude");
    }
    view(6, seen, "local");
    view(1, seen, "local");
    view(1, seen + day, "local");
    // A genuine change between later, unambiguous days still counts.
    view(2, seen + day, "local");
    view(2, seen + 2 * day, "claude");
    view(5, seen + 1, "local");
    mark(1, 1, seen + 10);
    mark(1, 2, seen + 20);
    const result = inspect(close());
    expect(result.coverage).toMatchObject({
      titles: 6,
      ambiguousTitles: 4,
      repeatedTitles: 3,
      changedRequests: 1,
      requested: { local: 1, claude: 1 },
      served: { local: 1, claude: 1 },
      positions: [2, 0, 0, 0, 0, 0],
    });
    expect(result.total).toMatchObject({
      titles: 6,
      starts14: { hits: 1 },
      continuation30: { hits: 1 },
    });
    expect(result.attribution.requested.local.starts14.hits).toBe(0);
    expect(result.attribution.requested.claude.starts14.hits).toBe(0);
  },
);

it("keeps an older Add from masquerading as a new start after removal and re-add", () => {
  const { db, view, mark, close } = fixture();
  const seen = asOf - 31 * day;
  // Add receipts occur during insertion, either in the same millisecond or afterwards.
  for (const [index, offset] of [-day, 1, 30, 41].entries()) {
    const id = index + 1;
    view(id, seen);
    mark(id, 1, seen + id * 10);
    mark(id, 2, seen + id * 10 + 2);
    db.insert(kv)
      .values({ key: "discover/add/" + String(id), value: String(seen + offset) })
      .run();
  }
  expect(inspect(close()).total).toMatchObject({
    titles: 4,
    starts14: { eligible: 2, hits: 2, excluded: 2 },
    continuation30: { eligible: 2, hits: 2 },
  });
});

it.each(["bad", String(asOf + 1)])(
  "rejects an invalid Add receipt before scoring (%s)",
  (value) => {
    const { db, view, mark, close } = fixture();
    view(1, asOf - 31 * day);
    mark(1, 1, asOf - 30 * day);
    db.insert(kv).values({ key: "discover/add/1", value }).run();
    expect(() => inspect(close())).toThrow();
  },
);

it("rejects a membership timestamp that changes the verdict with the operator's time zone", () => {
  const { db, view, mark, close } = fixture();
  const seen = asOf - 31 * day;
  view(1, seen);
  mark(1, 1, seen + day);
  db.$client.prepare("UPDATE show SET added_at = ?").run(iso(seen).slice(0, -1));
  expect(() => inspect(close())).toThrow(/membership/);
});

it("does not count an episode predating the current library membership as a new start", () => {
  const { db, view, mark, close } = fixture();
  const seen = asOf - 31 * day;
  view(1, seen);
  mark(1, 1, seen + 1);
  db.$client.prepare("UPDATE show SET added_at = ?").run(iso(seen + 2));
  expect(inspect(close()).total.starts14).toMatchObject({ excluded: 1, hits: 0 });
});

it("withholds interrupted first views before scoring without promoting repeats or section ties", () => {
  const { root, view, mark, close } = fixture();
  const since = asOf - 31 * day;
  const before = since - 1;
  view(1, before, "unavailable");
  view(1, since + day, "local");
  view(2, before, "archive", 7);
  view(2, since, "claude");
  view(2, since + day, "archive");
  view(3, before, "local");
  view(3, before, "claude");
  view(3, since, "archive");
  // A cross-section tie receives no credit or withheld count in either section.
  view(4, before, "local");
  view(4, before, "archive");
  view(4, since + day, "local");
  mark(1, 1, since + 1);
  mark(1, 2, since + 2);
  mark(2, 1, since + 3);
  // Exposure exactly at resumption counts, even for yesterday's publication.
  view(5, since, "claude", 1, true, 1, since - day);
  view(6, since, "archive", 7);
  view(7, since, "local");
  view(7, since, "claude");
  const path = close();
  const files = readdirSync(root);
  const saved = readFileSync(path);
  const all = inspect(path);
  expect(all).not.toHaveProperty("continuousSince");
  expect(all).not.toHaveProperty("withheld");
  expect(all.total).toMatchObject({
    titles: 4,
    starts14: { hits: 1 },
    continuation30: { hits: 1 },
  });
  expect(all.archive.total).toMatchObject({ titles: 2, starts14: { hits: 1 } });
  const result = run(path, iso(asOf), "--continuous-since", iso(since));
  expect(result.status, result.stderr).toBe(0);
  const kept = {
    titles: 2,
    feedback: { tracked: 2, mature14: 2, mature30: 2 },
    starts14: { eligible: 2, hits: 0 },
    continuation30: { eligible: 0, rate: null },
  };
  expect(JSON.parse(result.stdout)).toMatchObject({
    continuousSince: iso(since),
    withheld: { seasonal: 2, archive: 1 },
    observation: {
      cleanOutcomes: null,
      resumptionMayHaveExpired: false,
      seasonal: { withReceipt: { titles: 2 }, withoutReceipt: { titles: 0 } },
      archive: { withReceipt: { titles: 1 }, withoutReceipt: { titles: 0 } },
    },
    coverage: {
      titles: 2,
      ambiguousTitles: 1,
      repeatedTitles: 0,
      changedRequests: 0,
      fallbacks: 0,
      requested: { local: 0, claude: 1 },
      positions: [1, 0, 0, 0, 0, 0],
    },
    shared: { titles: 3, tied: 1 },
    attribution: { served: { local: { titles: 0 }, claude: { titles: 1 } } },
    total: kept,
    weeks: [kept],
    archive: {
      total: { titles: 1, starts14: { hits: 0 }, feedback: { tracked: 1 } },
      repeatedTitles: 0,
      firstSix: { titles: 0 },
      later: { titles: 1 },
    },
  });
  expect(result.stdout).not.toMatch(
    /tmdbId|private title|discover\/view|[a-f0-9]{64}|tracktv.sqlite/,
  );
  expect(readFileSync(path)).toEqual(saved);
  expect(readdirSync(root)).toEqual(files);
});

it("requires a canonical UTC resumption no later than the cutoff", () => {
  const { view, close } = fixture();
  view(1, asOf - 1);
  const path = close();
  const option = "--continuous-since";
  const empty = run(path, iso(asOf), option, iso(asOf));
  expect(empty.status, empty.stderr).toBe(0);
  expect(JSON.parse(empty.stdout)).toMatchObject({
    withheld: { seasonal: 1, archive: 0 },
    total: { titles: 0, starts14: { rate: null } },
    weeks: [],
  });
  for (const args of [
    [option],
    [option, iso(asOf + 1)],
    [option, "2025-02-30T00:00:00.000Z"],
    [option, "2025-05-26T12:00:00+00:00"],
    ["--since", iso(asOf)],
    [option, iso(asOf), "secret-name"],
  ]) {
    const result = run(path, iso(asOf), ...args);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toMatch(/secret-name|tracktv.sqlite/);
  }
});
