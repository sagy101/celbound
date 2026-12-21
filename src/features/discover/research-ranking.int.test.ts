import { mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import * as ranker from "../../domain/recommend/rank";
import { z } from "zod";
import { getDatabase, openDatabase } from "../../db/client";
import * as projection from "./evaluation/project-edition";
import { kv } from "../../db/schema";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { replayEvent } from "../research/replay-event";
import { comparisonBallots } from "./evaluation/inputs";
import { pilot } from "./evaluation/pilot";
import { pilotKey } from "./evaluation/pilot-key";
import { publicationSignature } from "./evaluation/publication-signature";
import { digest, freeze, prepare } from "./evaluation/snapshot";
import { researchEvent } from "../research/events";
import { changeResearch, researchStatus } from "../research/store.server";
import { dismissPick, getDiscover } from "./server";
import fall from "../../../tests/fixtures/discover/fall.json";
import winter from "../../../tests/fixtures/discover/winter.json";
import idMap from "../../../tests/fixtures/discover/id-map.json";

const dir = setupSuiteDatabase("celbound-ranking-");
let now = Date.UTC(2026, 10, 1);
beforeEach(() => {
  now += 2 * 86400000;
  vi.useFakeTimers({ toFake: ["Date"], now });
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("Claude_API_KEY", "");
  vi.stubEnv("DISCOVER_MEASUREMENT", "0");
  vi.stubEnv("DISCOVER_PILOT_DIR", "");
});
afterEach(() => {
  getDatabase().delete(kv).run();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function transport(reply?: (slots: number[]) => Promise<Response> | Response, catalog = fall) {
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.includes("raw.githubusercontent.com")) return Response.json(idMap);
    if (request.url === "https://graphql.anilist.co/") {
      const { variables } = z
        .object({ variables: z.object({ season: z.string() }) })
        .parse(await request.json());
      return Response.json(variables.season === "FALL" ? catalog : winter);
    }
    if (!reply || request.url !== "https://api.anthropic.com/v1/messages")
      throw Error("Unexpected request");
    const { messages } = z
      .object({ messages: z.tuple([z.object({ content: z.string() })]) })
      .parse(await request.json());
    const { candidates } = z
      .object({ candidates: z.array(z.object({ slot: z.int() })) })
      .parse(JSON.parse(messages[0].content));
    return reply(candidates.map((c) => c.slot));
  };
  vi.stubGlobal("fetch", send);
}

function storedEvents() {
  return getDatabase()
    .select()
    .from(kv)
    .all()
    .flatMap((row) => {
      if (!row.key.startsWith("research/event/")) return [];
      const { payload } = researchEvent.parse(JSON.parse(row.value));
      return [payload];
    });
}

function rankings() {
  return storedEvents().filter((p) => p.kind === "ranking");
}

async function dismissFirst() {
  const [first, second] = (await getDiscover()).picks;
  if (!first || !second) throw Error("Missing picks");
  await dismissPick(first.id, first.tmdbId);
  return { first, second };
}

it("keeps both pilot files and research events off with inherited settings", async () => {
  const path = mkdtempSync(join(dir, "prior-"));
  vi.stubEnv("DISCOVER_PILOT_DIR", path);
  vi.stubEnv("DISCOVER_MEASUREMENT", "1");
  transport();
  await dismissFirst();
  const result = await getDiscover();
  expect(readdirSync(path)).toEqual([]);
  expect(rankings()).toEqual([]);
  expect(result).not.toHaveProperty("researchPublication");
});

function start(providers = false) {
  return changeResearch({
    action: "start",
    revision: researchStatus().revision,
    days: 90,
    archive: false,
    providers,
    interactions: false,
  });
}
function success(slots: number[], variant = "") {
  return Response.json({
    model: variant === "mismatch" ? "different" : "claude-haiku-5-5",
    usage: {
      input_tokens: 431,
      output_tokens: variant === "partial" ? undefined : variant === "oversized" ? 257 : 21,
      cache_creation_input_tokens: variant === "cache" ? 50 : undefined,
      cache_read_input_tokens: variant === "cache" ? 10 : undefined,
      other: "private-marker",
    },
    stop_reason: "end_turn",
    content:
      variant === "invalid"
        ? []
        : [{ type: "text", text: JSON.stringify({ order: slots.toReversed() }) }],
  });
}

it("keeps the cutoff pool and attributes a late dismissal only to publication", async () => {
  transport();
  const { first, second } = await dismissFirst();
  start(true);
  vi.stubEnv("Claude_API_KEY", "fictional");
  vi.stubEnv("APP_VERSION", "1.2.3");
  let expected: number[] = [];
  transport(async (slots) => {
    expected = slots.toReversed();
    vi.setSystemTime(now + 500);
    await dismissPick(second.id, second.tmdbId);
    return success(slots);
  });
  const data = await getDiscover();
  const [saved] = rankings();
  expect(saved).toBeDefined();
  if (!saved) throw Error("No ranking");
  expect(saved).toMatchObject({
    cutoff: now,
    build: "1.2.3",
    attempt: { order: expected, source: "request", started: now },
    served: data.ranking,
  });
  expect(saved.catalog.find((c) => c.animeId === first.id)?.excluded).toBe("dismissed");
  expect(saved.pool).not.toContain(first.id);
  expect(saved.pool).toContain(second.id);
  expect(saved.stale).toEqual([second.id]);
  const replay = storedEvents().find((p) => p.kind === "replay");
  if (!replay) throw Error("Missing delayed replay");
  expect(replay.snapshot.publishedAt).toBe(now + 500);
  expect(replay.snapshot.stale).toEqual(saved.stale);
  const [ballot] = await comparisonBallots(freeze([replay.snapshot]));
  if (!ballot) throw Error("Missing delayed ballot");
  expect(replay.signature).toBe(
    publicationSignature(replay.edition, replay.snapshot, ballot.input, prepare(replay.snapshot)),
  );
  expect(saved.weights.some(([, value]) => value < 0)).toBe(true);
  expect(saved.preferences.length).toBeGreaterThan(0);
  expect(saved.picks).toEqual(
    data.picks.map(({ id, tmdbId, wildcard }) => ({ animeId: id, tmdbId, wildcard })),
  );
  expect(saved.picks.map((c) => c.animeId)).not.toContain(second.id);
  expect(data).toHaveProperty("researchPublication", saved.issue);
  expect(JSON.stringify(saved)).not.toMatch(
    /https:|fictional|Genre:|Tag:|Studio:|Adventure|Night Freight|quality|popularity/,
  );
  expect(JSON.stringify(data)).not.toMatch(/cutoff|fingerprint|preferences|weights/);
});

it.each([false, true])(
  "separates cached delivery from a new attempt, failed %s",
  async (failed) => {
    let calls = 0;
    transport((slots) => {
      calls++;
      return failed ? new Response(null, { status: 503 }) : success(slots);
    });
    await dismissFirst();
    vi.stubEnv("Claude_API_KEY", "fictional");
    start();
    const first = await getDiscover();
    const again = await getDiscover();
    const events = rankings();
    const fresh = events.find((e) => e.attempt?.source === "request");
    const reused = events.find((e) => e.attempt?.source === "cached");
    expect(calls).toBe(1);
    expect(events).toHaveLength(2);
    expect(fresh?.edition).toMatch(/^[a-f0-9]{64}$/);
    expect(fresh?.edition).toBe(reused?.edition);
    expect(fresh?.issue).not.toBe(reused?.issue);
    expect(first).toHaveProperty("researchPublication", fresh?.issue);
    expect(again).toHaveProperty("researchPublication", reused?.issue);
    expect(reused?.attempt?.order).toEqual(fresh?.attempt?.order);
    if (failed) {
      expect(fresh?.attempt?.run?.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(fresh?.attempt?.run?.usage).toBeUndefined();
    }
    expect(reused?.served).toBe(failed ? "unavailable" : "claude");
  },
);

it("rejects ranking that crossed an opt-out and a fresh interval", async () => {
  transport((slots) => {
    changeResearch({ action: "stop", revision: researchStatus().revision });
    start(true);
    return success(slots);
  });
  await dismissFirst();
  vi.stubEnv("Claude_API_KEY", "fictional");
  start(true);
  const project = vi.spyOn(projection, "projectEdition");
  onTestFinished(() => {
    project.mockRestore();
  });
  const data = await getDiscover();
  expect(project).not.toHaveBeenCalled();
  expect(data.ranking).toBe("claude");
  expect(data).not.toHaveProperty("researchPublication");
  expect(rankings()).toEqual([]);
  const next = await getDiscover();
  expect(next).toHaveProperty("researchPublication");
  expect(rankings()).toHaveLength(1);
  expect(rankings()[0]?.attempt).not.toHaveProperty("run");
});

it("never reconstructs measurements from a pre-consent ranking", async () => {
  transport(success);
  await dismissFirst();
  vi.stubEnv("Claude_API_KEY", "fictional");
  expect((await getDiscover()).ranking).toBe("claude");
  expect(storedEvents()).toEqual([]);
  start();
  await getDiscover();
  const [cached] = rankings();
  expect(cached?.attempt?.source).toBe("cached");
  expect(cached?.attempt).not.toHaveProperty("run");
});

it("counts only the original measured request, never the waiting or cached deliveries", async () => {
  vi.useFakeTimers({ toFake: ["Date", "performance"], now });
  let calls = 0;
  transport(async (slots) => {
    calls++;
    await new Promise<void>((resolve) => setImmediate(resolve));
    vi.advanceTimersByTime(37);
    return success(slots, "cache");
  });
  await dismissFirst();
  vi.stubEnv("Claude_API_KEY", "fictional");
  start();
  const results = await Promise.all([getDiscover(), getDiscover()]);
  results.push(await getDiscover());
  expect(calls).toBe(1);
  const attempts = rankings().map((r) => r.attempt);
  expect(attempts.map((a) => a?.source).sort()).toEqual(["cached", "pending", "request"]);
  expect(attempts.find((a) => a?.source === "request")?.run).toEqual({
    elapsedMs: 37,
    usage: {
      input_tokens: 431,
      output_tokens: 21,
      cache_creation_input_tokens: 50,
      cache_read_input_tokens: 10,
    },
  });
  for (const a of attempts.filter((a) => a?.source !== "request"))
    expect(a).not.toHaveProperty("run");
  const ordinary = getDatabase()
    .select()
    .from(kv)
    .all()
    .filter((row) => !row.key.startsWith("research/"));
  expect(JSON.stringify([results, ordinary])).not.toMatch(
    /input_tokens|output_tokens|elapsedMs|private-marker/,
  );
  expect(JSON.stringify(storedEvents())).not.toContain("private-marker");
});

it.each(["partial", "mismatch", "oversized", "timeout", "invalid"])(
  "measures the request without changing ranking on %s",
  async (reason) => {
    transport((slots) => {
      if (reason === "timeout") throw new DOMException("fixture", "TimeoutError");
      return success(slots, reason);
    });
    await dismissFirst();
    vi.stubEnv("Claude_API_KEY", "fictional");
    start();
    const result = await getDiscover();
    expect(result.ranking).toBe(
      reason === "timeout" || reason === "invalid" ? "unavailable" : "claude",
    );
    const run = rankings()[0]?.attempt?.run;
    expect(run?.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(run?.usage).toEqual(
      reason === "invalid" ? { input_tokens: 431, output_tokens: 21 } : undefined,
    );
  },
);

it("records locally served picks without inventing a request or counting an empty ballot", async () => {
  transport();
  start();
  const { first } = await dismissFirst();
  const after = await getDiscover();
  const records = rankings();
  expect(records).toHaveLength(2);
  expect(records.find((e) => e.edition === null)).toMatchObject({
    attempt: null,
    slots: [],
    served: "local",
  });
  const eligible = records.find((e) => e.edition !== null);
  expect(eligible?.attempt).toBeNull();
  expect(eligible?.pool).not.toContain(first.id);
  expect(eligible?.policy).toBe(2);
  expect(eligible?.local).toEqual(after.picks.slice(0, 6).map((c) => c.id));
  expect(eligible?.generated).toEqual(after.picks.map((c) => c.id));
  expect(eligible?.picks.map((c) => c.animeId)).toEqual(eligible?.generated);
  expect(researchStatus().editions).toBe(1);
  expect(storedEvents().some((p) => p.kind === "replay" || p.kind === "provider")).toBe(false);
});

it("publishes usable picks without an attribution link if research storage fails", async () => {
  transport();
  start();
  getDatabase().$client.exec(`CREATE TEMP TRIGGER reject_evidence BEFORE INSERT ON kv
    WHEN NEW.key GLOB 'research/event/*' BEGIN SELECT RAISE(ABORT,'fixture'); END`);
  try {
    const data = await getDiscover();
    expect(data.picks.length).toBeGreaterThan(0);
    expect(data).not.toHaveProperty("researchPublication");
    expect(rankings()).toEqual([]);
    expect(researchStatus().gaps).toBe(1);
  } finally {
    getDatabase().$client.exec("DROP TRIGGER reject_evidence");
  }
});

it("reconstructs the original slots and groups repeat deliveries before any views", async () => {
  transport();
  start(true);
  await dismissFirst();
  expect(storedEvents().some((p) => p.kind === "replay")).toBe(false);
  vi.setSystemTime(now + 100);
  const choose = ranker.choosePicks;
  const probe = vi.spyOn(ranker, "choosePicks").mockImplementation((...args) => {
    if (getDatabase().$client.inTransaction) throw Error("Ranking blocks concurrent writers");
    return choose(...args);
  });
  onTestFinished(() => {
    probe.mockRestore();
  });
  const offered = await getDiscover();
  vi.setSystemTime(now + 101);
  await getDiscover();
  const events = storedEvents();
  const replays = events.filter((p) => p.kind === "replay");
  expect(replays).toHaveLength(2);
  const row = replays.find((p) => p.issue === offered.researchPublication);
  if (!row) throw Error("Missing replay");
  const ranking = rankings().find((p) => p.issue === row.issue);
  expect(ranking?.edition).toBe(row.edition);
  expect(ranking?.publishedAt).toBe(row.snapshot.publishedAt);
  expect(ranking?.local).toEqual(row.local);
  expect(ranking?.slots).toEqual(row.slots);
  const source = events.find(
    (p) => p.kind === "provider" && p.provider === "anilist" && p.issue === row.issue,
  );
  expect(source).toMatchObject({
    provider: "anilist",
    observedAt: row.snapshot.cutoff,
    omitted: 0,
  });
  const saved = freeze([row.snapshot]);
  const [ballot] = await comparisonBallots(saved);
  if (!ballot) throw Error("Missing ballot");
  expect(saved.slots[0]).toEqual(row.slots);
  expect(digest(ballot.input)).toBe(row.input);
  expect(pilotKey(row.snapshot, row.slots, ballot.input)).toBe(row.edition);
  expect(publicationSignature(row.edition, row.snapshot, ballot.input, prepare(row.snapshot))).toBe(
    row.signature,
  );
  expect(row.snapshot.events).toMatchObject([{ key: "0", source: "dismiss", weight: -2 }]);
  expect(JSON.stringify(row)).not.toMatch(
    /https:|discover\/dismiss|Night Freight|fictional|library:|poster|trailer/,
  );
  expect(JSON.stringify(offered)).not.toMatch(/snapshot|signature|publishedAt|preferences/);
  expect((await pilot(replays.map((p) => freeze([p.snapshot])))).counts).toMatchObject({
    included: 1,
    duplicate: 1,
  });
  const bad = structuredClone(row);
  const [event] = bad.snapshot.events;
  if (!event) throw Error("Missing projected signal");
  event.key = "library:7";
  expect(replayEvent.safeParse(bad).success).toBe(false);
  event.key = "0";
  event.features["Genre: https://example.test"] = 1;
  expect(replayEvent.safeParse(bad).success).toBe(false);
});

it("records a gap and withholds replay when provider evidence fails to save", async () => {
  transport();
  await dismissFirst();
  start(true);
  getDatabase().$client.exec(`CREATE TEMP TRIGGER reject_provider BEFORE INSERT ON kv
    WHEN NEW.key GLOB 'research/event/*' AND json_extract(NEW.value,'$.payload.kind')='provider'
    BEGIN SELECT RAISE(ABORT,'fixture'); END`);
  try {
    const data = await getDiscover();
    expect(data.picks.length).toBeGreaterThan(0);
    expect(rankings()[0]?.edition).not.toBeNull();
    expect(storedEvents().some((p) => p.kind === "replay")).toBe(false);
    expect(researchStatus().gaps).toBe(1);
  } finally {
    getDatabase().$client.exec("DROP TRIGGER reject_provider");
  }
});

it("does not certify a frozen ballot when its profile cannot reproduce the live one", async () => {
  transport();
  await dismissFirst();
  getDatabase().$client
    .exec(`UPDATE kv SET value=json_set(value,'$.weights."Genre: SyntheticDrift"',100)
    WHERE key='discover/profile'`);
  start(true);
  const data = await getDiscover();
  expect(data.picks.length).toBeGreaterThan(0);
  expect(storedEvents().some((p) => p.kind === "provider")).toBe(true);
  expect(storedEvents().some((p) => p.kind === "replay")).toBe(false);
  expect(researchStatus().gaps).toBe(1);
});

it("allows a second writer to withdraw consent during projection and drops the stale visit", async () => {
  transport();
  const other = openDatabase(dir);
  onTestFinished(() => {
    other.$client.close();
  });
  other.$client.pragma("busy_timeout = 0");
  const original = projection.projectEdition;
  const project = vi.spyOn(projection, "projectEdition");
  onTestFinished(() => {
    project.mockRestore();
  });
  await dismissFirst();
  await getDiscover();
  const main = start();
  await getDiscover();
  expect(project).not.toHaveBeenCalled();
  changeResearch({ action: "stop", revision: main.revision });
  const { revision } = start(true);
  const prior = rankings();
  project.mockImplementationOnce((input) => {
    const snapshot = original(input);
    changeResearch({ action: "stop", revision }, other);
    start(true);
    return snapshot;
  });
  const result = await getDiscover();
  expect(researchStatus().revision).toBe(revision + 2);
  expect(result.picks.length).toBeGreaterThan(0);
  expect(result).not.toHaveProperty("researchPublication");
  expect(rankings()).toEqual(prior);
  expect(storedEvents().some((p) => p.kind === "replay" || p.kind === "provider")).toBe(false);
});

it("serves a valid edition while withholding replay for path-like provider labels", async () => {
  const catalog = structuredClone(fall);
  for (const item of catalog.data.Page.media) item.studios.nodes = [{ name: "A/B" }];
  transport(undefined, catalog);
  await dismissFirst();
  const before = await getDiscover();
  start(true);
  const after = await getDiscover();
  expect(after.picks).toEqual(before.picks);
  expect(after.researchPublication).toBeDefined();
  expect(storedEvents().some((p) => p.kind === "replay")).toBe(false);
  expect(researchStatus().gaps).toBe(1);
});
