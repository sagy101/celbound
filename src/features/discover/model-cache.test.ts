import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../../db/client";
import { deferred } from "../../tests/deferred";
import { kv } from "../../db/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rankingApiVersion, rankingBody } from "../../integrations/anthropic/client";
import { publishedRanking, selectSeason, type RankingTrace } from "./season-selection";
import { coordinates } from "./release";
import { createSeasonRanker } from "./model-ranking";

const weights = { "Genre: Adventure": 3 };
const response = (order: number[]) =>
  Response.json({
    stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify({ order }) }],
  });
const send = vi.fn<typeof fetch>();
const hour = 3_600_000;
let dir: string;
let db: ReturnType<typeof openDatabase>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "celbound-releases-"));
  db = openDatabase(dir);
  vi.stubEnv("Claude_API_KEY", "fictional");
  vi.stubGlobal("fetch", send.mockReset());
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 10, 1) });
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function small(ids: number[]) {
  return ids.map((id) => ({
    id,
    genres: [String(id)],
    features: { ["Tag: Seed" + String(id)]: 1 },
    popularity: 100,
    quality: 80,
    recommendedBy: null,
  }));
}

it("keeps eligible ranked releases across a restart and fills the remaining places locally", async () => {
  const rank = createSeasonRanker(() => db);
  // Keep a neutral wildcard separate from the five ordered titles in both lists.
  const pool = (ids: number[], wildcard: number) =>
    small([...ids, wildcard]).map((c) => (c.id === wildcard ? { ...c, quality: 96 } : c));
  send.mockResolvedValueOnce(response([5, 3, 1, 4, 2, 6]));
  const old = await rank(pool([11, 12, 13, 14, 15], 16), weights);
  expect(old.picks.map((p) => p.id)).toEqual([15, 13, 11, 14, 12, 16]);
  db.$client.close();
  db = openDatabase(dir);
  const restarted = createSeasonRanker(() => db);
  const current = pool([18, 15, 9, 10, 12], 17);
  const changed = await restarted(current, { "Tag: Seed18": 4 });
  expect(changed.ranking).toBe("claude");
  expect(changed.picks.map((p) => p.id)).toEqual([15, 12, 18, 9, 10, 17]);
  expect(changed.picks.at(-1)?.wildcard).toBe(true);
  // Corrections at publication can withdraw either or both ranked releases.
  expect(publishedRanking(changed, [15, 12, 18, 9])).toBe("claude");
  expect(publishedRanking(changed, [12, 18, 9])).toBe("local");
  expect(publishedRanking(changed, [18, 9])).toBe("local");
  const single = small([15, 9, 18, 10]);
  expect(await restarted(single, weights)).toEqual(await selectSeason(single, weights));
  // Newcomers do not become evidence for later requests.
  expect(await restarted(current, weights)).toMatchObject({ ranking: "claude" });
  expect(send).toHaveBeenCalledTimes(1);
});

it("never substitutes a corrected TV series, season, part or alias into an old ranking", async () => {
  const rank = createSeasonRanker(() => db);
  const original = small([1, 2]);
  const one = { tmdbId: 101, season: 1 };
  const two = { tmdbId: 102, season: 2, offset: 12 };
  const links = new Map([
    [1, one],
    [2, two],
  ]);
  send.mockResolvedValueOnce(response([2, 1]));
  const first = await rank(original, weights, links);
  expect(first.picks.map((p) => p.id)).toEqual([2, 1]);
  for (const altered of [
    { ...two, tmdbId: 103 },
    { ...two, season: 3 },
    { ...two, offset: 0 },
  ]) {
    const mapping = new Map([
      [1, one],
      [2, altered],
    ]);
    expect(await rank(original, weights, mapping)).toEqual(await selectSeason(original, weights));
  }
  const aliases = small([1, 3]);
  expect(
    await rank(
      aliases,
      weights,
      new Map([
        [1, one],
        [3, two],
      ]),
    ),
  ).toEqual(await selectSeason(aliases, weights));
  expect(await rank(original, weights, links)).toEqual(first);
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not reuse even identical titles across a season boundary or restart the clock", async () => {
  const start = Date.UTC(2026, 11, 31, 23, 59);
  vi.setSystemTime(start);
  const rank = createSeasonRanker(() => db);
  send.mockResolvedValueOnce(response([2, 1])).mockResolvedValueOnce(response([1, 2]));
  const choices = small([1, 2]);
  expect((await rank(choices, weights)).ranking).toBe("claude");
  vi.setSystemTime(start + 60_000);
  expect(await rank(choices, weights)).toEqual(await selectSeason(choices, weights));
  expect(send).toHaveBeenCalledTimes(1);
  vi.setSystemTime(start + hour);
  expect((await rank(choices, weights)).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(2);
});

it("honors the legacy cooldown without replaying an order on unproven release identities", async () => {
  const choices = small([1, 2, 3]);
  const start = Date.now();
  await selectSeason(choices, weights, (input, ids) => {
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([rankingApiVersion, rankingBody(input), ids]))
      .digest("hex");
    const order = [3, 1, 2];
    db.insert(kv)
      .values({
        key: "discover/ranking",
        value: JSON.stringify({ started: Date.now(), fingerprint, order }),
      })
      .run();
    return Promise.resolve(order);
  });
  const rank = createSeasonRanker(() => db);
  const corrected = new Map([
    [1, { tmdbId: 102, season: 1 }],
    [2, { tmdbId: 999, season: 3, offset: 13 }],
    [3, { tmdbId: 104, season: 1 }],
  ]);
  const local = await selectSeason(choices, weights);
  vi.setSystemTime(start + hour - 1);
  expect(await rank(choices, weights, corrected)).toEqual(local);
  expect(await rank(choices, weights)).toEqual(local);
  const changed = small([1, 2, 4]);
  expect(await rank(changed, weights)).toEqual(await selectSeason(changed, weights));
  expect(send).not.toHaveBeenCalled();
  vi.setSystemTime(start + hour);
  send.mockResolvedValueOnce(response([3, 1, 2]));
  expect((await rank(choices, weights, corrected)).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(1);
});

it("fails closed on an unreadable identity map and never upgrades unknown local picks", async () => {
  const rank = createSeasonRanker(() => db);
  send.mockResolvedValueOnce(response([2, 3, 1]));
  await rank(small([1, 2, 3]), weights);
  db.$client.prepare("UPDATE kv SET value = ? WHERE key <> 'discover/ranking'").run("{}");
  const same = small([1, 2, 3]);
  expect(await rank(same, weights)).toEqual(await selectSeason(same, weights));
  const changed = small([1, 3, 4]);
  expect(await rank(changed, weights)).toEqual(await selectSeason(changed, weights));
  expect(send).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + hour);
  send.mockResolvedValueOnce(response([3, 1, 2]));
  expect((await rank(same, weights)).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(2);
});

it("rejects a missing mapping instead of guessing a paid release identity", async () => {
  const choices = small([1, 2]);
  const rank = createSeasonRanker(() => db);
  expect(await rank(choices, weights, new Map())).toEqual(await selectSeason(choices, weights));
  expect(send).not.toHaveBeenCalled();
});

it("uses the catalog quarter even when ranking starts after the clock moved on", async () => {
  vi.setSystemTime(Date.UTC(2026, 3, 1, 0, 1));
  const rank = createSeasonRanker(() => db);
  const choices = small([1, 2]);
  send.mockResolvedValueOnce(response([2, 1]));
  const old = await rank(choices, weights, undefined, { year: 2026, name: "WINTER" });
  expect(old.ranking).toBe("claude");
  expect(await rank(choices, weights)).toEqual(await selectSeason(choices, weights));
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not publish a stale response if a concurrent write replaced the active claim", async () => {
  const rank = createSeasonRanker(() => db);
  const choices = small([1, 2]);
  const newer = JSON.stringify({ started: Date.now(), fingerprint: "0".repeat(64), order: null });
  send.mockImplementationOnce(() => {
    db.$client.prepare("UPDATE kv SET value = ? WHERE key = 'discover/ranking'").run(newer);
    return Promise.resolve(response([2, 1]));
  });
  expect(await rank(choices, weights)).toEqual(await selectSeason(choices, weights));
  expect(db.select().from(kv).all()).toEqual([{ key: "discover/ranking", value: newer }]);
});

it("does not pair an earlier identity record with a fresh, different order", async () => {
  const rank = createSeasonRanker(() => db);
  send.mockResolvedValueOnce(response([2, 3, 1])).mockResolvedValueOnce(response([1, 3, 2]));
  await rank(small([1, 2, 3]), weights);
  const previous = db
    .select()
    .from(kv)
    .all()
    .find((row) => row.key !== "discover/ranking");
  if (!previous) throw Error("Missing identity record");
  vi.setSystemTime(Date.now() + hour);
  await rank(small([5, 6, 7]), weights);
  db.$client.prepare("UPDATE kv SET value = ? WHERE key = ?").run(previous.value, previous.key);
  const stale = small([1, 2, 6]);
  expect(await rank(stale, weights)).toEqual(await selectSeason(stale, weights));
  expect(send).toHaveBeenCalledTimes(2);
});

it("rolls back an interrupted identity write without releasing the attempt", async () => {
  const choices = small([1, 2]);
  const rank = createSeasonRanker(() => db);
  const local = await selectSeason(choices, weights);
  db.$client.exec(`CREATE TRIGGER interrupt_saved_ranking BEFORE INSERT ON kv
    WHEN NEW.key = 'discover/ranking/slots'
    BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
  send.mockResolvedValueOnce(response([2, 1]));
  expect(await rank(choices, weights)).toEqual(local);
  db.$client.exec("DROP TRIGGER interrupt_saved_ranking");
  expect(await rank(choices, weights)).toEqual(local);
  expect(send).toHaveBeenCalledTimes(1);
});

it("never returns an expired response even if no new request has claimed the window", async () => {
  const choices = small([1, 2]);
  const rank = createSeasonRanker(() => db);
  send.mockImplementationOnce(() => {
    vi.setSystemTime(Date.now() + hour);
    return Promise.resolve(response([2, 1]));
  });
  expect(await rank(choices, weights)).toEqual(await selectSeason(choices, weights));
  send.mockResolvedValueOnce(response([1, 2]));
  expect((await rank(choices, weights)).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(2);
});

it("falls back when genre limits leave one previously ranked title and five local additions", async () => {
  const rank = createSeasonRanker(() => db);
  const pool = small([1, 2, 3, 4, 5, 6, 7]).map((c) => ({
    ...c,
    genres: c.id <= 3 ? ["Adventure"] : c.genres,
    quality: c.id === 3 ? 96 : 80,
  }));
  const taste = { "Genre: Food": 1 };
  send.mockResolvedValueOnce(response([1, 2]));
  expect((await rank(pool.slice(0, 2), taste)).ranking).toBe("claude");
  expect(await rank(pool, taste)).toEqual(await selectSeason(pool, taste));
  expect(send).toHaveBeenCalledTimes(1);
});

// Keep a separate wildcard so it does not obscure the model order under test.
function rankedPool(ids: number[]) {
  return small([...ids, 99]).map((c) => (c.id === 99 ? { ...c, quality: 96 } : c));
}

it("reuses an unchanged ballot after 61 minutes and a restart until its effective input changes", async () => {
  const start = Date.now();
  const choices = rankedPool([1, 2, 3]);
  send.mockResolvedValueOnce(response([2, 3, 1, 4])).mockResolvedValueOnce(response([3, 2, 1, 4]));
  const first = await createSeasonRanker(() => db)(choices, weights);
  expect(first.ranking).toBe("claude");
  db.$client.close();
  db = openDatabase(dir);
  const rank = createSeasonRanker(() => db);
  vi.setSystemTime(start + hour + 60_000);
  const trace: RankingTrace = {};
  expect(await rank(choices, weights, undefined, undefined, trace)).toEqual(first);
  expect(send).toHaveBeenCalledTimes(1);
  expect(trace.attempt).toMatchObject({ source: "cached", started: start });
  expect(trace.attempt).not.toHaveProperty("run");
  const changed = { "Genre: Adventure": -2 };
  expect((await rank(choices, changed)).picks.map((p) => p.id)).toEqual([3, 2, 1, 99]);
  expect(send).toHaveBeenCalledTimes(2);
});

it("keeps the last validated order through a failed refresh, restart and retry", async () => {
  const start = Date.now();
  const choices = rankedPool([1, 2, 3]);
  const revised = rankedPool([1, 2, 4]);
  send
    .mockResolvedValueOnce(response([2, 3, 1, 4]))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(response([1, 2, 3, 4]));
  const rank = createSeasonRanker(() => db);
  const first = await rank(choices, weights);
  vi.setSystemTime(start + hour);
  const trace: RankingTrace = {};
  const fallback = await rank(revised, weights, undefined, undefined, trace);
  expect(trace.attempt?.source).toBe("request");
  expect(trace.attempt?.run).toBeDefined();
  expect(trace.response).toEqual({ retained: [2, 1, 4] });
  expect(fallback.ranking).toBe("claude");
  expect(fallback.picks.map((p) => p.id)).toEqual([2, 1, 4, 99]);
  db.$client.close();
  db = openDatabase(dir);
  const restarted = createSeasonRanker(() => db);
  vi.setSystemTime(start + 2 * hour - 1);
  expect(await restarted(revised, weights)).toEqual(fallback);
  expect((await restarted(small([2, 4, 5]), weights)).ranking).toBe("local");
  vi.setSystemTime(start + 2 * hour);
  expect(await restarted(choices, weights)).toEqual(first);
  expect(send).toHaveBeenCalledTimes(2);
  expect((await restarted(revised, weights)).picks.map((p) => p.id)).toEqual([1, 2, 4, 99]);
  expect(send).toHaveBeenCalledTimes(3);
});

it("serves eligible prior picks during a refresh while identical callers share the new result", async () => {
  const original = rankedPool([1, 2]);
  const revised = rankedPool([1, 2, 3]);
  const rank = createSeasonRanker(() => db);
  const hold = deferred<Response>();
  send.mockResolvedValueOnce(response([2, 1, 3])).mockReturnValueOnce(hold.promise);
  const first = await rank(original, weights);
  vi.setSystemTime(Date.now() + hour);
  const a = rank(revised, weights);
  const b = rank(revised, weights);
  expect(await rank(original, weights)).toEqual(first);
  expect((await createSeasonRanker(() => db)(revised, weights)).picks.map((p) => p.id)).toEqual([
    2, 1, 3, 99,
  ]);
  hold.resolve(response([3, 1, 2, 4]));
  expect(await a).toEqual(await b);
  expect((await a).picks.map((p) => p.id)).toEqual([3, 1, 2, 99]);
  expect(send).toHaveBeenCalledTimes(2);
});

it("refreshes a changed quality score and labels surviving picks as retained on timeout", async () => {
  const rank = createSeasonRanker(() => db);
  const choices = rankedPool([1, 2, 3]);
  send
    .mockResolvedValueOnce(response([2, 3, 1, 4]))
    .mockRejectedValueOnce(new DOMException("Timeout", "TimeoutError"));
  const first = await rank(choices, weights);
  vi.setSystemTime(Date.now() + hour);
  const updated = choices.map((c) => ({ ...c, quality: c.quality + 1 }));
  const trace: RankingTrace = {};
  const result = await rank(updated, weights, undefined, undefined, trace);
  expect(send).toHaveBeenCalledTimes(2);
  expect(trace.response).toEqual({ retained: [2, 3, 1, 4] });
  expect(result.picks.map((p) => p.id)).toEqual(first.picks.map((p) => p.id));
  expect(result.picks[0]?.why).toContain("81%");
  const revisit: RankingTrace = {};
  expect(
    await createSeasonRanker(() => db)(updated, weights, undefined, undefined, revisit),
  ).toEqual(result);
  expect(revisit.response).toEqual(trace.response);
  expect(revisit.attempt?.source).toBe("cached");
  expect(revisit.attempt).not.toHaveProperty("run");
  const exact: RankingTrace = {};
  expect(await rank(choices, weights, undefined, undefined, exact)).toEqual(first);
  expect(exact.response).toEqual([2, 3, 1, 4]);
  expect(send).toHaveBeenCalledTimes(2);
  const saved = db.select().from(kv).all();
  expect(JSON.stringify(saved)).not.toMatch(
    /fictional|Genre:|Tag:|Adventure|Seed|preferences|candidates/,
  );
});

it("keeps the same ballot across reordered disputed starts but refreshes changed evidence", async () => {
  const rank = createSeasonRanker(() => db);
  const choices = small([1, 2]);
  const later = { season: 2, offset: 12 };
  const earlier = { season: null, offset: 0 };
  const mapping = (disputedStarts: (typeof later | typeof earlier)[]) =>
    new Map([
      [1, { tmdbId: 101, season: null, disputedStarts }],
      [2, { tmdbId: 102, season: null, disputedStarts: [later, earlier] }],
    ]);
  send.mockResolvedValueOnce(response([2, 1])).mockResolvedValueOnce(response([1, 2]));
  const first = await rank(choices, weights, mapping([later, earlier]));
  vi.setSystemTime(Date.now() + hour);
  expect(await rank(choices, weights, mapping([earlier, later]))).toEqual(first);
  expect(send).toHaveBeenCalledTimes(1);
  expect((await rank(choices, weights, mapping([earlier, later, later]))).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(2);
});

it("recognizes a pre-upgrade ranking with unsorted disputed rows", async () => {
  const choices = small([1, 2]);
  const mapping = new Map(
    choices.map(({ id }) => [
      id,
      {
        tmdbId: id + 100,
        season: null,
        disputedStarts: [
          { season: 2, offset: 12 },
          { season: 2, offset: 0 },
        ],
      },
    ]),
  );
  const digest = (parts: object) =>
    createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  const season = { year: 2026, name: "FALL" } as const;
  const first = await selectSeason(choices, weights, (input, ids) => {
    const slots = ids.map((id) =>
      digest([season.year, season.name, id, coordinates(mapping.get(id))]),
    );
    const fingerprint = digest([rankingApiVersion, rankingBody(input), slots]);
    const order = [2, 1];
    const value = JSON.stringify({ started: Date.now() - hour, fingerprint, order });
    db.insert(kv)
      .values([
        { key: "discover/ranking", value },
        {
          key: "discover/ranking/slots",
          value: JSON.stringify({ proof: digest([value, slots]), slots }),
        },
      ])
      .run();
    return Promise.resolve(order);
  });
  expect(await createSeasonRanker(() => db)(choices, weights, mapping, season)).toEqual(first);
  expect(send).not.toHaveBeenCalled();
});
