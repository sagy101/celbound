import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { choosePicks } from "../../domain/recommend/rank";
import { updateProfile } from "../../domain/taste/profile";
import { createSeasonRanker } from "./model-ranking";

const weights = { "Genre: Adventure": 3, "Tag: School": -2, "library:999998": 8 };
const candidates = Array.from({ length: 35 }, (_, i) => ({
  id: 800000 + i,
  title: "Private candidate " + String(i),
  quality: 80,
  popularity: 140,
  recommendedBy: i === 2 ? "Private library title" : null,
  features: { "Genre: Adventure": 1, ["Tag: Theme" + String(i)]: 1 },
  genres: ["G" + String(i % 7)],
}));
const baseline = choosePicks(candidates, weights);
const response = (order: number[], stop = "end_turn") =>
  Response.json({
    stop_reason: stop,
    content: [{ type: "text", text: JSON.stringify({ order }) }],
  });
const order = Array.from({ length: 30 }, (_, i) => 30 - i);
const send = vi.fn<typeof fetch>();
const hour = 3_600_000;
let dir: string;
let db: ReturnType<typeof openDatabase>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "celbound-ranking-"));
  db = openDatabase(dir);
  vi.stubEnv("Claude_API_KEY", "fixture-test");
  vi.stubGlobal("fetch", send);
  send.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("sends bounded anonymous traits only and applies the validated order without surrendering explanations or diversity", async () => {
  send.mockResolvedValueOnce(response(order));
  const rank = createSeasonRanker(() => db);
  const result = await rank(candidates, weights);
  expect(result.ranking).toBe("claude");
  expect(result.picks).toHaveLength(6);
  expect(result.picks).not.toEqual(baseline);
  const shortlist = choosePicks(candidates, weights, 30);
  expect(result.picks.every((p) => shortlist.some((s) => s.id === p.id))).toBe(true);
  expect(result.picks.filter((p) => p.wildcard)).toHaveLength(1);
  for (const g of new Set(candidates.map((c) => c.genres[0]))) {
    expect(
      result.picks.filter((p) => candidates.find((c) => c.id === p.id)?.genres[0] === g).length,
    ).toBeLessThanOrEqual(2);
  }
  expect(result.picks.every((p) => p.why.length > 0)).toBe(true);
  const call = send.mock.calls[0];
  if (!call) throw Error("No model call");
  const req = new Request(...call);
  expect(req.url).toBe("https://api.anthropic.com/v1/messages");
  expect(req.method).toBe("POST");
  expect(req.headers.get("x-api-key")).toBe("fixture-test");
  expect(req.redirect).toBe("error");
  const body = await req.text();
  expect(body).not.toMatch(/fixture-test|Private|999998|80000|library:/);
  const envelope = z
    .object({ messages: z.tuple([z.object({ content: z.string() })]) })
    .parse(JSON.parse(body));
  const payload = z
    .object({
      candidates: z.array(z.object({ slot: z.int() })),
      preferences: z.array(z.tuple([z.string(), z.number()])),
    })
    .parse(JSON.parse(envelope.messages[0].content));
  expect(payload.candidates.map((c) => c.slot)).toEqual([...order].reverse());
  expect(payload.preferences.some(([k]) => k === "Genre: Adventure")).toBe(true);
});
it("avoids inference for a cold start, empty candidate pool or disabled integration", async () => {
  const rank = createSeasonRanker(() => db);
  for (const pref of [{}, { "Tag: Nothing": 0 }, { "library:999998": 5 }]) {
    expect((await rank(candidates, pref)).ranking).toBe("local");
  }
  expect((await rank([], weights)).picks).toEqual([]);
  expect((await rank(candidates.slice(0, 1), weights)).ranking).toBe("local");
  vi.stubEnv("Claude_API_KEY", "  ");
  expect(await rank(candidates, weights)).toEqual({ picks: baseline, ranking: "local" });
  expect(send).not.toHaveBeenCalled();
});
it("shares concurrent requests and reuses the result until expiry, without mixing up changed preferences", async () => {
  const rank = createSeasonRanker(() => db);
  send.mockImplementation(() => Promise.resolve(response(order)));
  const [a, b] = await Promise.all([rank(candidates, weights), rank(candidates, weights)]);
  expect(a.ranking).toBe("claude");
  expect(a).toEqual(b);
  vi.setSystemTime(Date.now() + 60_000);
  expect(await rank(candidates, weights)).toEqual(a);
  expect(send).toHaveBeenCalledTimes(1);
  const changed = { "Genre: Adventure": -4 };
  const updated = await rank(candidates, changed);
  expect(updated.ranking).toBe("claude");
  expect(updated.picks.some((p) => p.why.includes("Adventure"))).toBe(false);
  expect(await rank(candidates, weights)).toEqual(a);
  expect(send).toHaveBeenCalledTimes(1);
});
it.each([
  ["omissions", () => response(order.slice(0, -1))],
  ["duplicates", () => response([1, ...order.slice(1)])],
  ["invented slots", () => response([41, ...order.slice(1)])],
  ["refusal", () => response(order, "refusal")],
  ["truncation", () => response(order, "max_tokens")],
  ["invalid JSON", () => new Response("not-json")],
  ["unexpected response format", () => Response.json({})],
  [
    "network",
    () => {
      throw new TypeError("unreachable");
    },
  ],
  [
    "unexpected properties",
    () =>
      Response.json({
        stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify({ order, why: "invented" }) }],
      }),
  ],
  ["authentication", () => new Response(null, { status: 401 })],
  [
    "timeout",
    () => {
      throw new DOMException("Timeout", "TimeoutError");
    },
  ],
])("uses the unmodified local ranking on %s and allows a later retry", async (_label, make) => {
  const rank = createSeasonRanker(() => db);
  send
    .mockImplementationOnce(() => Promise.resolve().then(make))
    .mockResolvedValueOnce(response(order));
  const result = await rank(candidates, weights);
  expect(result).toEqual({ picks: baseline, ranking: "unavailable" });
  expect(await rank(candidates, weights)).toEqual(result);
  expect(send).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + hour - 1);
  expect(await createSeasonRanker(() => db)(candidates, weights)).toEqual(result);
  expect(send).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 1);
  expect((await rank(candidates, weights)).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(2);
});
it("shares a rolling one-hour wait across restarts, changes of day and fresh lists", async () => {
  const start = Date.UTC(2026, 1, 2, 23, 58);
  vi.setSystemTime(start);
  send.mockImplementation(() => Promise.resolve(response(order)));
  const first = await createSeasonRanker(() => db)(candidates, weights);
  expect(first.ranking).toBe("claude");
  db.$client.close();
  db = openDatabase(dir);
  const rank = createSeasonRanker(() => db);
  for (let i = 1; i <= 11; i++) {
    vi.setSystemTime(start + i * 300_000);
    const revised = candidates.map((c) => ({ ...c, quality: i }));
    expect((await rank(revised, weights)).ranking).toBe("claude");
    expect(await rank(candidates, weights)).toEqual(first);
  }
  vi.setSystemTime(start + hour - 1);
  const replacements = candidates.map((c) => ({ ...c, id: c.id + 50 }));
  expect((await rank(replacements, weights)).ranking).toBe("local");
  expect(send).toHaveBeenCalledTimes(1);
  vi.setSystemTime(start + hour);
  expect((await rank(replacements, weights)).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(2);
  const stored = db.select().from(kv).all();
  expect(stored).toHaveLength(2);
  expect(JSON.stringify(stored)).not.toMatch(
    /fixture-test|Private|Genre:|Tag:|preferences|candidates/,
  );
});

it("reserves the attempt before network I/O across database connections", async () => {
  const other = openDatabase(dir);
  let release!: (response: Response) => void;
  send.mockReturnValue(
    new Promise<Response>((resolve) => {
      release = resolve;
    }),
  );
  try {
    const a = createSeasonRanker(() => db)(candidates, weights);
    const b = createSeasonRanker(() => other)(candidates.slice(1), weights);
    expect(db.$client.inTransaction).toBe(false);
    expect(await createSeasonRanker(() => other)(candidates, weights)).toEqual({
      ranking: "local",
      picks: baseline,
    });
    release(response(order));
    const [first, second] = await Promise.all([a, b]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(first.ranking).toBe("claude");
    expect(second.ranking).toBe("local");
    expect(await createSeasonRanker(() => other)(candidates, weights)).toEqual(first);
  } finally {
    other.$client.close();
  }
});

it("discards a delayed reply when the same ranker claims a new window", async () => {
  let release!: (response: Response) => void;
  send
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    )
    .mockResolvedValueOnce(response(order.toReversed()));
  const rank = createSeasonRanker(() => db);
  const late = rank(candidates, weights);
  vi.setSystemTime(Date.now() + hour);
  const next = rank(candidates, weights);
  expect(send).toHaveBeenCalledTimes(2);
  const fresh = await next;
  release(response(order));
  expect((await late).ranking).toBe("local");
  expect(fresh.ranking).toBe("claude");
  expect(await createSeasonRanker(() => db)(candidates, weights)).toEqual(fresh);
  expect(send).toHaveBeenCalledTimes(2);
});

it("keeps tracking local when the cooldown cannot be reserved", async () => {
  db.$client.pragma("query_only = ON");
  const rank = createSeasonRanker(() => db);
  send.mockResolvedValue(response(order));
  expect(await rank(candidates, weights)).toEqual({ picks: baseline, ranking: "local" });
  expect(send).not.toHaveBeenCalled();
});

it("scores a held-out completion without including that watch event in the model input", async () => {
  const history = ["Drama", "Comedy", "Drama", "Adventure"];
  const features = (g: string) => ({ ["Genre: " + g]: 1 });
  const trained = updateProfile(
    undefined,
    history
      .slice(0, -1)
      .map((g, i) => ({ features: features(g), at: i, key: String(i), weight: 4 })),
    5,
  );
  const choices = ["Drama", "Comedy", "Mystery", "Adventure", "Fantasy", "Horror"].map((g, id) => ({
    id,
    features: features(g),
    genres: [g],
    quality: 80,
    popularity: 100,
    recommendedBy: null,
  }));
  const original = choosePicks(choices, trained.weights);
  const heldout = choices.find((c) => c.genres[0] === history.at(-1))?.id;
  const before = original.findIndex((p) => p.id === heldout);
  expect(before).toBeGreaterThan(0);
  // Fixed response tests the end-to-end metric without giving the model the held-out answer.
  send.mockResolvedValueOnce(response([3, 1, 2, 4, 5, 6]));
  const result = await createSeasonRanker(() => db)(choices, trained.weights);
  const call = send.mock.calls[0];
  if (!call) throw Error("No model call");
  const body = await new Request(...call).text();
  const envelope = z
    .object({ messages: z.tuple([z.object({ content: z.string() })]) })
    .parse(JSON.parse(body));
  const { preferences } = z
    .object({ preferences: z.array(z.tuple([z.string(), z.number()])) })
    .parse(JSON.parse(envelope.messages[0].content));
  expect(preferences.map(([trait]) => trait)).toEqual(["Genre: Drama", "Genre: Comedy"]);
  expect(before + 1).toBe(3);
  expect(result.picks[0]?.id).toBe(heldout);
  expect(result.picks[0]?.why).toMatch(/AniList/);
});
