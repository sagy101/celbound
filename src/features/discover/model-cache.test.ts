import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rankingApiVersion, rankingBody } from "../../integrations/anthropic/client";
import { publishedRanking, selectSeason } from "./season-selection";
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
