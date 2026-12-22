import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { expect, it, onTestFinished } from "vitest";

import { rotateBinding } from "./binding";
import type { ResearchControl } from "./model";
import { researchEvent, type ResearchEvent } from "./events";

function run(...args: string[]) {
  return spawnSync(process.execPath, ["scripts/research.ts", ...args], {
    encoding: "utf8",
    timeout: 8000,
    env: { DISCOVER_MEASUREMENT: "1", DISCOVER_ARCHIVE_MEASUREMENT: "1" },
  });
}

function fixture() {
  const parent = mkdtempSync(join(tmpdir(), "private-research-"));
  const root = join(parent, "data");
  mkdirSync(root, { mode: 0o700 });
  const file = join(root, "tracktv.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE kv(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  onTestFinished(() => {
    db.close();
    rmSync(parent, { recursive: true, force: true });
  });
  return { root, db, parent, output: join(parent, "detached") };
}

it("leaves a library with only legacy measurements off and refuses an export", () => {
  const { root, db, output } = fixture();
  db.exec("INSERT INTO kv VALUES ('discover/view/legacy', 'private')");
  const result = run("readiness", root);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ active: false, events: 0, intervals: [] });

  expect(run("export", root, output).status).toBe(1);
  expect(readdirSync(root)).toEqual(["tracktv.sqlite"]);
});

it("rejects a missing database without creating one or printing its private path", () => {
  const { root } = fixture();
  const result = run("readiness", join(root, "private-directory"));
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatch(/^Cannot /);
  expect(result.stderr).not.toContain(root);
  expect(readdirSync(root)).toEqual(["tracktv.sqlite"]);
});

function observed() {
  const context = fixture();
  const { db, root } = context;
  db.exec("PRAGMA journal_mode=WAL");
  const day = 86_400_000;
  const since = Date.now() - 40 * day;
  const period: ResearchControl["intervals"][number] = {
    id: randomUUID(),
    since,
    until: since + 15 * day,
    expiresAt: since + 90 * day,
    notice: 1,
    days: 90,
    archive: false,
    interactions: true,
    gaps: 0,
    count: 2,
    members: [123456],
  };
  const binding = randomUUID();
  rotateBinding(root, binding);
  const base = { version: 1, interval: period.id, at: since + 1 } as const;
  const tmdbId = 983742;
  const first: ResearchEvent = {
    ...base,
    id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    scope: "seasonal",
    payload: {
      kind: "exposure",
      issue: randomUUID(),
      section: "picks",
      observation: {
        type: "dwell",
        tmdbId,
        animeId: 7,
        wildcard: false,
        position: 1,
        publishedPosition: 1,
        lead: true,
      },
    },
  };
  const second: ResearchEvent = {
    ...base,
    id: "00000000-0000-4000-8000-000000000001",
    scope: "library",
    payload: {
      kind: "actions",
      action: "add",
      tmdbId,
      addedAt: new Date(since + 1).toISOString(),
      source: "search",
      animeId: null,
      progress: "nothing",
    },
  };
  const write = db.prepare("INSERT INTO kv VALUES(?,?)");
  write.run("research/control", JSON.stringify({ revision: 2, binding, intervals: [period] }));
  for (const event of [first, second])
    write.run("research/event/" + event.id, JSON.stringify(event));
  return { ...context, binding, first, second, period };
}

it("reports only aggregate coverage and uses the stop date for follow-up", () => {
  const { root, period, db } = observed();
  const result = run("readiness", root);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    version: 1,
    active: false,
    activeScopes: [],
    events: 2,
    intervals: [
      {
        since: period.since,
        until: period.until,
        expiresAt: period.expiresAt,
        firstAt: period.since + 1,
        lastAt: period.since + 1,
        gaps: 0,
        count: 2,
        interactions: true,
        providers: false,
        archive: false,
        views: 1,
        mature14: 1,
        mature30: 0,
        editions: 0,
        excluded: 0,
        repeated: 0,
        independentGroups: null,
        developmentUpperBound: 0,
        confirmationReady: false,
      },
    ],
  });
  db.exec(
    "UPDATE kv SET value=json_set(value,'$.payload.source','unrecognized-sensitive-value') WHERE key GLOB 'research/event/0*'",
  );
  expect(run("readiness", root).stdout).toBe(result.stdout);
});

it("exports validated events in insertion order with private, reproducible checksums and cutoffs", () => {
  const { root, db, parent, output, binding, first, second, period } = observed();
  const before = db.prepare("PRAGMA data_version").get();
  const result = run("export", root, output);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ version: 1, exported: 2, detached: true });
  expect(result.stderr).not.toContain(root);
  expect(statSync(output).mode & 0o777).toBe(0o700);
  const read = (file: string) => readFileSync(join(output, file), "utf8");
  expect(
    read("events.jsonl")
      .trim()
      .split("\n")
      .map((line) => researchEvent.parse(JSON.parse(line))),
  ).toEqual([first, second]);
  expect(JSON.parse(read("manifest.json"))).toEqual({
    version: 1,
    revision: 2,
    intervals: [period],
    events: 2,
  });
  expect(JSON.parse(read("analysis.json"))).toMatchObject([
    { asOf: period.until, gaps: 0, memberships: [{ marks: 0 }] },
  ]);
  const names = ["events.jsonl", "analysis.json", "manifest.json"];
  expect(readdirSync(output).sort()).toEqual([...names, "SHA256SUMS"].sort());
  for (const file of [...names, "SHA256SUMS"]) {
    expect(statSync(join(output, file)).mode & 0o777).toBe(0o600);
    expect(read(file)).not.toContain(binding);
  }
  expect(read("SHA256SUMS")).toBe(
    names
      .map((name) => createHash("sha256").update(read(name)).digest("hex") + "  " + name + "\n")
      .join(""),
  );
  const other = join(parent, "again");
  expect(run("export", root, other).status).toBe(0);
  expect(readFileSync(join(other, "SHA256SUMS"), "utf8")).toBe(read("SHA256SUMS"));
  expect(db.prepare("PRAGMA data_version").get()).toEqual(before);
});

it("rejects stale binding and does not recreate authorization from a database copy", () => {
  const { root, output } = observed();
  rotateBinding(root, randomUUID());
  expect(run("readiness", root).status).toBe(1);
  expect(run("export", root, output).status).toBe(1);
  expect(existsSync(output)).toBe(false);
});

it.each([
  [
    "mismatched byte count",
    "UPDATE kv SET value=json_set(value,'$.intervals[0].bytes',1) WHERE key='research/control'",
  ],
  ["partial restore", "DELETE FROM kv WHERE key GLOB 'research/event/0*'"],
  ["mismatched key", "UPDATE kv SET key='research/event/bad' WHERE key GLOB 'research/event/0*'"],
  [
    "late event",
    "UPDATE kv SET value=json_set(value,'$.at',9999999999999) WHERE key GLOB 'research/event/0*'",
  ],
  [
    "expired interval",
    "UPDATE kv SET value=json_set(value,'$.intervals[0].since',1,'$.intervals[0].until',2,'$.intervals[0].expiresAt',7776000001) WHERE key='research/control'",
  ],
  [
    "unapproved archive interaction",
    "UPDATE kv SET value=json_set(value,'$.scope','interactions','$.payload.section','archive','$.payload.observation.type','preview') WHERE key GLOB 'research/event/f*'",
  ],
])("refuses %s on both paths", (reason, sql) => {
  const { root, output, db } = observed();
  db.exec(sql);
  expect(run("readiness", root).status, reason).toBe(1);
  expect(run("export", root, output).status, reason).toBe(1);
  expect(existsSync(output)).toBe(false);
});

it.each([
  ["search", "seasonal"],
  ["streaming", "library"],
  ["ranking", "library"],
  ["tracking", "seasonal"],
  ["actions", "interactions"],
  ["exposure", "library"],
])("refuses %s under mismatched %s metadata before reporting counts", (kind, scope) => {
  const { root, db } = observed();
  if (scope !== "interactions")
    db.exec(
      "UPDATE kv SET value=json_set(value,'$.intervals[0].interactions',json('false')) WHERE key='research/control'",
    );
  db.prepare(
    "UPDATE kv SET value=json_set(value,'$.scope',?,'$.payload.kind',?) WHERE key GLOB 'research/event/0*'",
  ).run(scope, kind);
  const result = run("readiness", root);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
});

it("preserves occupied destinations and keeps exports outside the installation", () => {
  const { root, output } = observed();
  mkdirSync(output, { mode: 0o700 });
  const saved = join(output, "saved");
  writeFileSync(saved, "preserved");
  expect(run("export", root, output).status).toBe(1);
  expect(readFileSync(saved, "utf8")).toBe("preserved");
  expect(run("export", root, join(root, "other")).status).toBe(1);
});
it("rejects symlinks, public parents and build contexts", () => {
  const { root, output, parent } = observed();
  mkdirSync(output, { mode: 0o700 });
  const nested = join(output, "nested");
  const link = join(parent, "link");
  symlinkSync(output, link);
  expect(run("export", root, join(link, "nested")).status).toBe(1);
  chmodSync(output, 0o755);
  expect(run("export", root, nested).status).toBe(1);
  chmodSync(output, 0o700);
  writeFileSync(join(output, ".git"), "worktree");
  expect(run("export", root, nested).status).toBe(1);
  expect(existsSync(nested)).toBe(false);
  rmSync(join(output, ".git"));
  writeFileSync(join(output, "Dockerfile"), "FROM scratch");
  expect(run("export", root, nested).status).toBe(1);
});
it("rejects and redacts invalid private fields", () => {
  const { root, db, output } = observed();
  db.exec(
    "UPDATE kv SET value=json_set(value,'$.payload.private','unrecognized-sensitive-value') WHERE key GLOB 'research/event/0*'",
  );
  const result = run("export", root, output);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).not.toMatch(/private-research-|unrecognized-sensitive-value|983742/);
});

it("uses verified byte counts and exposes only active scope names for a live interval", () => {
  const { root, output, db } = observed();
  db.exec(`UPDATE kv SET value=json_set(value,'$.intervals[0].until',null,'$.intervals[0].bytes',
      (SELECT sum(length(cast(value AS blob))) FROM kv WHERE key GLOB 'research/event/*'))
    WHERE key='research/control'`);
  const start = Date.now();
  const result = run("readiness", root);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    active: true,
    activeScopes: ["library", "interactions", "seasonal"],
    intervals: [{ mature30: 1 }],
  });
  expect(run("export", root, output).status).toBe(0);
  const [report] = z
    .array(z.object({ asOf: z.int() }))
    .parse(JSON.parse(readFileSync(join(output, "analysis.json"), "utf8")));
  expect(report?.asOf).toBeGreaterThanOrEqual(start);
  expect(report?.asOf).toBeLessThanOrEqual(Date.now());
});

it("reports distinct ballots, repeated visits and exclusions without reading private ranking fields", () => {
  const { root, db, period } = observed();
  const write = db.prepare("INSERT INTO kv VALUES(?,?)");
  const edition = "b".repeat(64);
  for (const digest of [edition, edition, null]) {
    const id = randomUUID();
    // Only the metadata projection is needed to check coverage.
    write.run(
      "research/event/" + id,
      JSON.stringify({
        id,
        version: 1,
        interval: period.id,
        at: period.since,
        scope: "seasonal",
        payload: { kind: "ranking", edition: digest },
      }),
    );
  }
  db.exec(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].count',5,'$.intervals[0].gaps',2) WHERE key='research/control'",
  );
  const result = run("readiness", root);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).not.toContain(edition);
  expect(JSON.parse(result.stdout)).toMatchObject({
    intervals: [
      {
        firstAt: period.since,
        lastAt: period.since + 1,
        count: 5,
        gaps: 2,
        editions: 1,
        excluded: 1,
        repeated: 1,
        developmentUpperBound: 1,
        independentGroups: null,
        confirmationReady: false,
      },
    ],
  });
});

it("rejects duplicate envelope keys that could smuggle an event past its time window", () => {
  const { root, db, output } = observed();
  db.exec(
    `UPDATE kv SET value=substr(value,1,length(value)-1)||',"at":0}' WHERE key GLOB 'research/event/0*'`,
  );
  expect(run("export", root, output).status).toBe(1);
  expect(existsSync(output)).toBe(false);
});

it("passes opening membership exclusions to the private analysis", () => {
  const { root, db, output } = observed();
  db.exec(`DELETE FROM kv WHERE key GLOB 'research/event/0*';
    UPDATE kv SET value=json_set(value,'$.intervals[0].count',1,'$.intervals[0].members[0]',983742) WHERE key='research/control'`);
  const result = run("export", root, output);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(readFileSync(join(output, "analysis.json"), "utf8"))).toMatchObject([
    { exposures: [{ start14: null, priorMember: true, excluded: "prior-or-unknown" }] },
  ]);
});

it("counts consented search and streaming interactions without revealing selections or counting views", () => {
  const { root, output, db, period } = observed();
  db.exec("DELETE FROM kv WHERE key GLOB 'research/event/*'");
  const save = db.prepare("INSERT INTO kv VALUES(?,?)");
  const interactions: ResearchEvent["payload"][] = [
    { kind: "search", tmdbId: 983742, surface: "catalog", rank: 4, selection: "quick-add" },
    {
      kind: "streaming",
      tmdbId: 983742,
      observation: { action: "link", destination: "episode-search" },
    },
  ];
  for (const payload of interactions) {
    const id = randomUUID();
    save.run(
      "research/event/" + id,
      JSON.stringify({
        id,
        version: 1,
        at: period.since,
        interval: period.id,
        scope: "interactions",
        payload,
      }),
    );
  }
  const result = run("readiness", root);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ events: 2, intervals: [{ views: 0 }] });
  expect(result.stdout).not.toMatch(/983742|quick-add|episode-search/);
  expect(run("export", root, output).status).toBe(0);
  db.exec(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].interactions',json('false')) WHERE key='research/control'",
  );
  expect(run("readiness", root).status).toBe(1);
});

it("exports a retained opening library without events and refuses empty retained content", () => {
  const { root, output, parent, db, period } = observed();
  db.exec(`DELETE FROM kv WHERE key GLOB 'research/event/*';
    UPDATE kv SET value=json_set(value,'$.intervals[0].count',0,'$.intervals[0].bytes',0) WHERE key='research/control'`);
  const result = run("export", root, output);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ version: 1, exported: 0, detached: true });
  expect(readFileSync(join(output, "events.jsonl"), "utf8")).toBe("");
  expect(JSON.parse(readFileSync(join(output, "manifest.json"), "utf8"))).toMatchObject({
    events: 0,
    intervals: [{ members: period.members }],
  });
  expect(readFileSync(join(output, "SHA256SUMS"), "utf8")).toContain(
    createHash("sha256").digest("hex") + "  events.jsonl",
  );
  db.exec(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].members',json('[]')) WHERE key='research/control'",
  );
  const empty = join(parent, "empty");
  expect(run("export", root, empty).status).toBe(1);
  expect(existsSync(empty)).toBe(false);
});

it("keeps provider text private and requires an explicit provider grant on both paths", () => {
  const { root, db, period, output } = observed();
  const id = randomUUID();
  const title = "Fictional River at Noon";
  const synopsis = "Fictional Synopsis";
  const payload = {
    kind: "provider",
    provider: "tmdb",
    observedAt: period.since,
    tmdbId: 983742,
    occasion: "add",
    title,
    originalTitle: null,
    synopsis,
    score: 7.3,
    votes: 88,
  };
  db.prepare("INSERT INTO kv VALUES(?,?)").run(
    "research/event/" + id,
    JSON.stringify({
      version: 1,
      id,
      at: period.since,
      interval: period.id,
      scope: "providers",
      payload,
    }),
  );
  db.exec(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].count',3) WHERE key='research/control'",
  );
  const privateText = /Fictional|983742/;
  for (const args of [
    ["readiness", root],
    ["export", root, output],
  ]) {
    const result = run(...args);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toMatch(privateText);
  }
  expect(existsSync(output)).toBe(false);
  db.exec(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].providers',json('true')) WHERE key='research/control'",
  );
  const summary = run("readiness", root);
  expect(summary.status, summary.stderr).toBe(0);
  expect(JSON.parse(summary.stdout)).toMatchObject({ events: 3, intervals: [{ providers: true }] });
  const result = run("export", root, output);
  expect(result.status, result.stderr).toBe(0);
  expect(summary.stdout + summary.stderr + result.stdout + result.stderr).not.toMatch(privateText);
  expect(readFileSync(join(output, "events.jsonl"), "utf8")).toContain(synopsis);
});

const consent = { kind: "shortcut-consent", enabled: true } as const;
const declined = { ...consent, enabled: false };
const lookup = {
  kind: "shortcut",
  showId: 798346,
  season: 2,
  episode: 14,
  destination: "series",
  evidence: {
    method: "title",
    reads: 3,
    aliasTried: false,
    episodeLink: true,
    selectorTried: true,
    seriesConfirmed: true,
    episodeConfirmed: false,
    reason: "unverified-episode",
  },
} as const;

function shortcuts(...entries: { payload: object; offset?: number; scope?: string }[]) {
  const context = observed();
  const { db, period, second } = context;
  db.prepare(
    "UPDATE kv SET value=json_set(value,'$.intervals[0].count',?) WHERE key='research/control'",
  ).run(period.count + entries.length);
  const insert = db.prepare("INSERT INTO kv VALUES(?,?)");
  for (const [index, { payload, offset, scope }] of entries.entries()) {
    const id = randomUUID();
    const at = period.since + (offset ?? index + 2);
    const event = { ...second, id, payload, at, scope: scope ?? "library" };
    insert.run("research/event/" + id, JSON.stringify(event));
  }
  return context;
}

it("keeps shortcut results private and counts episode fallbacks separately from series lookups", () => {
  const { root, output } = shortcuts(
    { payload: consent },
    { payload: lookup },
    { payload: declined },
    { payload: consent },
    {
      payload: {
        ...lookup,
        destination: "episode",
        evidence: { ...lookup.evidence, reason: "episode", episodeConfirmed: true },
      },
    },
    {
      payload: {
        kind: "shortcut",
        showId: lookup.showId,
        destination: "series",
        evidence: {
          ...lookup.evidence,
          reason: "series",
          episodeLink: false,
          selectorTried: false,
        },
      },
    },
    { payload: declined },
  );
  const summary = run("readiness", root);
  expect(summary.status, summary.stderr).toBe(0);
  expect(JSON.parse(summary.stdout)).toMatchObject({ intervals: [{ shortcutLookups: 3 }] });
  const result = run("export", root, output);
  expect(result.status, result.stderr).toBe(0);
  expect(summary.stdout + result.stdout).not.toMatch(/"showId"|unverified-episode/);
  const rows = readFileSync(join(output, "events.jsonl"), "utf8").trim().split("\n");
  expect(JSON.parse(rows[3] ?? "")).toMatchObject({ payload: lookup });
  expect(JSON.parse(readFileSync(join(output, "analysis.json"), "utf8"))).toMatchObject([
    {
      shortcutDiagnostics: {
        episodes: {
          destinations: { series: 1, episode: 1 },
          reasons: { "unverified-episode": 1, episode: 1 },
        },
        series: { destinations: { series: 1 }, reasons: { series: 1 } },
      },
    },
  ]);
});

it.each([
  ["no decision", [{ payload: lookup }]],
  [
    "later opt-in at the same time",
    [
      { payload: lookup, offset: 2 },
      { payload: consent, offset: 2 },
    ],
  ],
  ["withdrawn opt-in", [{ payload: consent }, { payload: declined }, { payload: lookup }]],
  ["backdated result", [{ payload: consent, offset: 5 }, { payload: lookup }]],
  ["wrong consent scope", [{ payload: consent, scope: "interactions" }, { payload: lookup }]],
  ["wrong result scope", [{ payload: consent }, { payload: lookup, scope: "interactions" }]],
  ["malformed decision", [{ payload: { ...consent, enabled: "yes" } }, { payload: lookup }]],
] as const)("rejects shortcut diagnostics with %s before readiness and export", (_, entries) => {
  const { root, output } = shortcuts(...entries);
  expect(run("readiness", root).status).toBe(1);
  expect(run("export", root, output).status).toBe(1);
  expect(existsSync(output)).toBe(false);
});

it("keeps shortcut permission within its own research period", () => {
  const { root, output, period, db, binding, second } = shortcuts({ payload: consent });
  const since = period.since + 20 * 86400000;
  const next = {
    ...period,
    since,
    id: randomUUID(),
    count: 1,
    until: null,
    expiresAt: since + 90 * 86400000,
  };
  const event = { ...second, id: randomUUID(), at: since, interval: next.id, payload: lookup };
  db.prepare("UPDATE kv SET value=? WHERE key='research/control'").run(
    JSON.stringify({ revision: 3, binding, intervals: [{ ...period, count: 3 }, next] }),
  );
  db.prepare("INSERT INTO kv VALUES(?,?)").run("research/event/" + event.id, JSON.stringify(event));
  expect(run("readiness", root).status).toBe(1);
  expect(run("export", root, output).status).toBe(1);
  expect(existsSync(output)).toBe(false);
});

it("rejects shortcut details outside the closed export schema without echoing them", () => {
  const { root, output } = shortcuts(
    { payload: consent },
    { payload: { ...lookup, site: "private-site-value" } },
  );
  const result = run("export", root, output);
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).not.toContain("private-site-value");
  expect(existsSync(output)).toBe(false);
});
