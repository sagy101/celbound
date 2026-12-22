import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { openDatabase } from "../../db/client";
import { changeResearch, record, researchStatus } from "./store.server";
import { choosePicks } from "../../domain/recommend/rank";
import { comparisonBallots } from "../discover/evaluation/inputs";
import { pilotKey } from "../discover/evaluation/pilot-key";
import { publicationSignature } from "../discover/evaluation/publication-signature";
import { digest, freeze, prepare, readFrozen } from "../discover/evaluation/snapshot";
import { project } from "./projection";
import { rotateBinding } from "./binding";
import type { ResearchControl } from "./model";
import { rankingEvent, type RankingEvent } from "./ranking-event";
import type { ReplayEvent } from "./replay-event";
import type { ProviderEvent } from "./provider-event";

const day = 86400000;
const start = Date.now() - 35 * day;
async function edition(title: number, index = title, since = start, size = 2, observedAt?: number) {
  const cutoff = since + 10 * index,
    publishedAt = cutoff + 1,
    issue = randomUUID();
  const candidates = Array.from({ length: size }, (_, n) => n + 1).map((i) => ({
    id: 10 * title + i,
    tmdbId: 100 * title + i,
    genres: size > 2 ? ["Genre " + String(i)] : ["Quiet"],
    features: { "Tag: Quiet": 1 },
    quality: 60 + i,
    ...(i === 1 &&
      observedAt !== undefined && { mal: { mean: 9.33, votes: 10000, at: observedAt } }),
    popularity: 100 + i,
    recommended: false,
    connection: "none" as const,
  }));
  const snapshot = {
    caseId: cutoff,
    ...(observedAt !== undefined && { qualityPolicy: "mal-first-v1" as const }),
    cutoff,
    publishedAt,
    candidates,
    events: [],
    library: [],
    dismissed: [],
    sequels: [],
    stale: [],
    context: { "Tag: Quiet": 1 },
  };
  const frozen = freeze([snapshot]),
    prepared = prepare(snapshot);
  const [ballot] = await comparisonBallots(frozen);
  if (!ballot) throw Error("Expected fictional ballot");
  const { slots } = prepared;
  const edition = pilotKey(snapshot, slots, ballot.input);
  const local = choosePicks(prepared.eligible, prepared.weights).map((p) => p.id);
  const replay: ReplayEvent = {
    kind: "replay",
    issue,
    snapshot,
    edition,
    slots,
    local,
    mapping: candidates.map((c) => [c.id, c.tmdbId]),
    input: digest(ballot.input),
    signature: publicationSignature(edition, snapshot, ballot.input, prepared),
  };
  const ranking: RankingEvent = {
    kind: "ranking",
    issue,
    edition,
    cutoff,
    publishedAt,
    year: 2026,
    quarter: "SUMMER",
    build: null,
    policy: observedAt === undefined ? 1 : 3,
    catalog: candidates.map((c) => ({
      animeId: c.id,
      tmdbId: c.tmdbId,
      season: null,
      offset: null,
      mapping: "mapped",
      excluded: null,
      connection: "none",
      traits: [[1, 1]],
      affinity: 1,
    })),
    pool: candidates.map((c) => c.id),
    slots,
    local,
    stale: [],
    weights: [[1, 1]],
    context: [[1, 1]],
    preferences: [[1, 7]],
    generated: local,
    ranking: "local",
    served: "local",
    picks:
      observedAt === undefined
        ? []
        : local.map((animeId) => ({ animeId, tmdbId: animeId + 90 * title, wildcard: false })),
    sequels: [],
    upcoming: [],
    attempt: null,
  };
  const provider: Extract<ProviderEvent, { provider: "anilist" }> = {
    kind: "provider",
    provider: "anilist",
    issue,
    observedAt: cutoff,
    candidates: candidates.map((c) => ({
      animeId: c.id,
      title: "Private Catalog",
      originalTitle: null,
      synopsis: null,
      votes: null,
      scoreObservedAt: null,
      score: c.quality,
      popularity: c.popularity,
    })),
    omitted: 0,
  };
  return { replay, ranking, provider, at: publishedAt + 2 };
}

function fixture() {
  const parent = mkdtempSync(join(tmpdir(), "projection-"));
  const data = join(parent, "data"),
    out = join(parent, "review");
  mkdirSync(data, { mode: 0o700 });
  const db = new DatabaseSync(join(data, "tracktv.sqlite"));
  db.exec("CREATE TABLE kv(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  onTestFinished(() => {
    db.close();
    rmSync(parent, { recursive: true, force: true });
  });
  const binding = randomUUID();
  rotateBinding(data, binding);
  const control: ResearchControl = { revision: 1, binding, intervals: [] };
  function period(since = start) {
    const p: ResearchControl["intervals"][number] = {
      id: randomUUID(),
      since,
      until: since + day * 32,
      expiresAt: since + 90 * day,
      notice: 1,
      days: 90,
      archive: false,
      providers: true,
      interactions: false,
      gaps: 0,
      count: 0,
      bytes: 0,
    };
    control.intervals.push(p);
    function write(payload: object, at: number, scope: string) {
      const id = randomUUID(),
        text = JSON.stringify({ id, at, scope, interval: p.id, version: 1, payload });
      db.prepare("INSERT INTO kv VALUES(?,?)").run("research/event/" + id, text);
      p.count++;
      p.bytes = (p.bytes ?? 0) + Buffer.byteLength(text);
    }
    function add(row: Awaited<ReturnType<typeof edition>>, withReplay = true) {
      write(row.ranking, row.at, "seasonal");
      write(row.provider, row.at, "providers");
      if (withReplay) write(row.replay, row.at, "providers");
    }
    return { add, write, p };
  }
  function writeControl() {
    db.prepare("INSERT OR REPLACE INTO kv VALUES('research/control',?)").run(
      JSON.stringify(control),
    );
  }
  function run(since = start, save = false) {
    writeControl();
    return spawnSync(
      process.execPath,
      [
        "node_modules/jiti/lib/jiti-cli.mjs",
        "scripts/research.ts",
        "project",
        data,
        String(since),
        ...(save ? [out] : []),
      ],
      { timeout: 10000, encoding: "utf8", env: {} },
    );
  }
  return { period, run, out, db, data, writeControl };
}

it("keeps the six-pick baseline while projecting older and multi-spread publications", async () => {
  const { period, db } = fixture();
  const { add, p, write } = period();
  p.archive = true;
  add(await edition(1));
  const row = await edition(2, 2, start, 18);
  const evidence = {
    releaseDate: "2026-10",
    traits: {
      styleTags: ["CGI"],
      studioIds: [91],
      authorIds: [75],
      compositionIds: [76],
      screenplayIds: [77],
    },
  } satisfies Pick<(typeof row.provider.candidates)[number], "releaseDate" | "traits">;
  row.provider.candidates = row.provider.candidates.map((c) => ({ ...c, ...evidence }));
  write(
    {
      kind: "provider",
      provider: "anilist-archive",
      section: "archive",
      issue: randomUUID(),
      observedAt: row.at,
      candidates: [{ animeId: 82, ...evidence }],
    } satisfies ProviderEvent,
    row.at,
    "providers",
  );
  const { ranking, replay } = row;
  ranking.policy = 2;
  const byId = new Map(ranking.catalog.map((c) => [c.animeId, c.tmdbId]));
  ranking.generated = [
    ...ranking.local,
    ...ranking.pool.filter((id) => !ranking.local.includes(id)),
  ];
  ranking.picks = ranking.generated.map((animeId) => {
    const tmdbId = byId.get(animeId);
    if (!tmdbId) throw Error("Expected release");
    return { animeId, tmdbId, wildcard: false };
  });
  add(row);
  const { summary, files } = await project(db, p, Date.now());
  expect(summary.included).toBe(2);
  expect(files?.["manifest.json"]).not.toMatch(/styleTags|releaseDate|CGI|studioIds|authorIds/);
  expect(replay.local).toEqual(ranking.generated.slice(0, 6));
  const removed = ranking.generated.slice(0, 1);
  expect(
    rankingEvent.safeParse({ ...ranking, stale: removed, picks: ranking.picks.slice(1) }).success,
  ).toBe(true);
  for (const invalid of [
    { policy: 1 },
    { generated: [...ranking.generated, 999], stale: [999] },
    { local: ranking.generated },
    { picks: ranking.picks.toReversed() },
    { stale: removed },
    { generated: [11, 11], stale: [11], picks: [] },
  ])
    expect(rankingEvent.safeParse({ ...ranking, ...invalid }).success).toBe(false);
});

it("freezes the first twenty distinct ordered inputs without opening outcomes or later companions", async () => {
  const { period, run, out } = fixture();
  const { add, write } = period();
  const rows = await Promise.all(Array.from({ length: 21 }, (_, i) => edition(i + 1)));
  for (const row of rows.toReversed()) add(row, row !== rows.at(-1));
  add(await edition(1, 5.5));
  // An invalid outcome must be invisible to projection, including its validation path.
  write({ kind: "shortcut-consent", enabled: true }, start + 225, "library");
  write({ kind: "shortcut", private: "withheld outcome" }, start + 230, "library");
  write({ kind: "actions", private: "withheld outcome" }, start + 250, "library");
  write({ kind: "exposure", section: "picks", observation: { type: 17 } }, start + 300, "seasonal");
  const result = run(start, true);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).not.toMatch(/Quiet|Private Catalog|withheld|tmdbId|snapshot/);
  expect(JSON.parse(result.stdout)).toMatchObject({
    included: 20,
    remaining: 0,
    repeated: 1,
    deferred: 1,
    mature14: 20,
    mature30: 20,
    independentGroups: null,
  });
  const manifest = readFrozen(readFileSync(join(out, "manifest.json"), "utf8"));
  expect(manifest.cases.map((c) => c.caseId)).toEqual(
    rows.slice(0, 20).map((r) => r.replay.snapshot.caseId),
  );
  expect(JSON.parse(result.stdout)).toMatchObject({ sha256: manifest.sha256 });
  expect(statSync(out).mode & 0o777).toBe(0o700);
  expect(readdirSync(out).sort()).toEqual(["SHA256SUMS", "bindings.json", "manifest.json"]);
  expect(JSON.parse(readFileSync(join(out, "bindings.json"), "utf8"))).toEqual({
    version: 1,
    sha256: manifest.sha256,
    bindings: rows.slice(0, 20).flatMap((row) => row.replay.mapping),
  });
  for (const file of readdirSync(out)) {
    expect(statSync(join(out, file)).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(out, file), "utf8")).not.toMatch(/Private Catalog|withheld outcome/);
  }
  expect(run().stdout).toBe(result.stdout);
}, 20000);

it("keeps two ten-input periods separate and refuses to freeze an incomplete selection", async () => {
  const { period, run, out } = fixture();
  const second = start + 32 * day;
  for (const since of [start, second]) {
    const { add, p } = period(since);
    p.until = since === start ? second : null;
    for (let i = 1; i <= 10; i++) add(await edition(i, i, since));
  }
  for (const since of [start, second]) {
    const result = run(since);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ included: 10, remaining: 10 });
  }
  expect(run(start, true).status).toBe(1);
  expect(existsSync(out)).toBe(false);
}, 20000);

it("excludes skipped publications and keeps an equivalent tie at the twentieth timestamp", async () => {
  const { period, run } = fixture();
  const { add } = period();
  const skipped = await edition(35);
  skipped.ranking.edition = null;
  skipped.ranking.slots = [];
  add(skipped, false);
  for (let i = 1; i <= 19; i++) add(await edition(i));
  const last = await edition(20, 36);
  add(last);
  add(await edition(20, 36));
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    included: 20,
    excluded: 1,
    repeated: 1,
    ties: 1,
  });
});

it("reports zero eligible inputs without fabricating a case", async () => {
  const { period, run } = fixture();
  const skipped = await edition(3);
  skipped.ranking.edition = null;
  skipped.ranking.slots = [];
  period().add(skipped, false);
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    included: 0,
    excluded: 1,
    remaining: 20,
    sha256: null,
  });
});

it.each([
  "gap",
  "no consent",
  "bytes",
  "repeated issue",
  "missing replay",
  "missing catalog",
  "truncation",
  "late score",
  "changed trait",
  "wrong slots",
  "duplicate alias",
  "boundary tie",
])("refuses %s before deduplication and releases no private output", async (reason) => {
  const { period, run, out, db } = fixture();
  const { p, write, add } = period();
  const first = await edition(1);
  switch (reason) {
    case "gap":
      p.gaps = 1;
      break;
    case "no consent":
      p.providers = false;
      break;
    case "bytes":
      p.bytes = 1;
      break;
    case "repeated issue":
      write(first.provider, first.at, "providers");
      break;
    case "missing catalog":
      first.provider.candidates.pop();
      break;
    case "truncation":
      first.provider.omitted = 1;
      break;
    case "late score":
      for (const c of first.provider.candidates) c.scoreObservedAt = first.at;
      break;
    case "changed trait":
      for (const c of first.replay.snapshot.candidates) c.features = { "Tag: Drift": 1 };
      break;
    case "wrong slots":
      first.ranking.slots = first.ranking.slots.toReversed();
      break;
  }
  add(first, reason !== "missing replay");
  if (reason === "boundary tie") {
    for (let i = 2; i <= 20; i++) add(await edition(i));
    add(await edition(21, 20));
    add(await edition(22), false); // A later missing replay must stay outside the window.
    await expect(project(db, p, Date.now())).rejects.toThrow(
      "Different eligible editions have the same publication time",
    );
    return;
  }
  if (reason === "duplicate alias") add(await edition(2));
  if (reason === "missing replay") add(await edition(1, 1.5));
  if (reason === "duplicate alias") {
    const alias = await edition(1, 3.5);
    const [c] = alias.ranking.catalog,
      [m] = alias.provider.candidates;
    if (!c || !m) throw Error("Missing fictional alias");
    alias.ranking.catalog.push({ ...c, animeId: 21, excluded: "duplicate" });
    alias.provider.candidates.push({ ...m, animeId: 21 });
    alias.replay.mapping.push([21, 101]);
    add(alias);
  }
  if (reason !== "bytes" && reason !== "gap" && reason !== "no consent") {
    await expect(project(db, p, Date.now())).rejects.toThrow();
    return;
  }
  const result = run();
  expect(result.status, reason).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).not.toMatch(/Quiet|Private Catalog|tmdbId|snapshot|projection-/);
  expect(existsSync(out)).toBe(false);
});

it("reconstructs a mixed-policy period keeping MAL in the provider replay alone", async () => {
  const { period, db } = fixture();
  const { add, p } = period();
  add(await edition(1));
  const current = await edition(2, 2, start, 2, start);
  expect(current.ranking.local).not.toEqual((await edition(2)).ranking.local);
  expect(JSON.stringify(current.ranking)).not.toMatch(/mean|votes/);
  add(current);
  expect((await project(db, p, Date.now())).summary.included).toBe(2);
});
it.each(["before consent", "policy", "score", "wrong candidate"] as const)(
  "rejects a MAL replay with changed evidence: %s",
  async (why) => {
    const { period, db } = fixture();
    const { add, p } = period();
    const current = await edition(1, 1, start, 2, start);
    const [first, second] = current.replay.snapshot.candidates;
    if (!first?.mal || !second) throw Error("Missing fixture");
    if (why === "policy") current.ranking.policy = 2;
    if (why === "score") first.mal.mean = 8;
    if (why === "before consent") first.mal.at = start - 1;
    if (why === "wrong candidate") {
      second.mal = first.mal;
      delete first.mal;
    }
    add(current);
    await expect(project(db, p, Date.now())).rejects.toThrow();
  },
);

it("does not save a rating from before the provider details opt-in", async () => {
  const path = mkdtempSync(join(tmpdir(), "mal-consent-"));
  const db = openDatabase(path);
  onTestFinished(() => {
    db.$client.close();
    rmSync(path, { recursive: true, force: true });
  });
  const status = changeResearch(
    {
      action: "start",
      revision: 0,
      days: 90,
      providers: true,
      archive: false,
      interactions: false,
    },
    db,
  );
  if (!status.since) throw Error("Missing period");
  const row = await edition(1, 0, status.since, 2, status.since - 1);
  expect(record("providers", () => row.replay, undefined, db)).toBeUndefined();
  expect(researchStatus(db).gaps).toBe(1);
  const valid = await edition(2, 0, status.since, 2, status.since);
  expect(record("providers", () => valid.replay, undefined, db)).toBe(true);
});

it.each([
  ["replay", "previous interval"],
  ["provider", "previous interval"],
  ["replay", "future observation"],
  ["provider", "future observation"],
] as const)(
  "validates MAL observations before detached export of %s with a %s",
  async (kind, fault) => {
    const { period, data, out, writeControl } = fixture();
    const previous = period(start - 33 * day);
    previous.add(await edition(2, 2, previous.p.since, 2, previous.p.since));
    const current = period();
    const { replay, at } = await edition(1, 1, start, 2, start);
    const first = replay.snapshot.candidates[0];
    if (!first?.mal) throw Error("Missing rating");
    const payload =
      kind === "replay"
        ? replay
        : ({
            kind: "provider",
            provider: "mal",
            observedAt: start,
            tmdbId: 101,
            animeId: 11,
            malId: 5,
            section: "seasonal",
            releaseDate: "2025-01-01",
            state: "verified",
            title: "Private Catalog",
            englishTitle: null,
            originalTitle: null,
            synopsis: null,
            score: first.mal.mean,
            votes: first.mal.votes,
          } satisfies ProviderEvent);
    const invoke = (...args: string[]) =>
      spawnSync(process.execPath, ["scripts/research.ts", ...args], {
        encoding: "utf8",
        timeout: 10000,
        env: {},
      });
    current.write(payload, at, "providers");
    writeControl();
    const valid = invoke("export", data, out + "-valid");
    expect(valid.status, valid.stderr).toBe(0);
    expect(readFileSync(join(out + "-valid", "events.jsonl"), "utf8")).toContain("Private Catalog");

    const observed = fault === "previous interval" ? start - 1 : start + 1;
    if (payload.kind === "replay") first.mal.at = observed;
    else payload.observedAt = observed;
    current.write(payload, start, "providers");
    writeControl();
    const summary = invoke("readiness", data);
    expect(summary.status, summary.stderr).toBe(0);
    expect(summary.stdout).not.toMatch(/Quiet|Private Catalog|tmdbId|snapshot/);
    const blocked = invoke("export", data, out);
    expect(blocked.status).toBe(1);
    expect(blocked.stdout).toBe("");
    expect(blocked.stderr).not.toMatch(/Quiet|Private Catalog|tmdbId|snapshot/);
    expect(existsSync(out)).toBe(false);
  },
);
