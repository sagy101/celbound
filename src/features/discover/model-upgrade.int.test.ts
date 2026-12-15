import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { openDatabase } from "../../db/client";
import journal from "../../db/migrations/meta/_journal.json";
import { kv } from "../../db/schema";
import { choosePicks } from "../../domain/recommend/rank";
import { createSeasonRanker } from "./model-ranking";

const hour = 3_600_000;
const weights = { "Genre: Adventure": 2 };
const profile = {
  key: "discover/profile",
  value: JSON.stringify({ at: 100, weights, events: {} }),
};
const releases = [1, 2].map((id) => ({
  id,
  genres: ["Adventure"],
  features: weights,
  quality: 80,
  popularity: 100,
  recommendedBy: null,
}));
const send = vi.fn<typeof fetch>();
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "celbound-upgrade-"));
  vi.stubEnv("Claude_API_KEY", "fictional-key");
  vi.stubGlobal("fetch", send);
  send.mockReset().mockImplementation(() =>
    Promise.resolve(
      Response.json({
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"order":[2,1]}' }],
      }),
    ),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

// v0.1.5 persisted taste before calling Claude, but kept paid attempts in memory.
function previousVersion() {
  const folder = join(dir, "old");
  mkdirSync(join(folder, "meta"), { recursive: true });
  const entries = journal.entries.slice(0, 2);
  writeFileSync(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const { tag } of entries) {
    const file = tag + ".sql";
    copyFileSync(join(import.meta.dirname, "../../db/migrations", file), join(folder, file));
  }
  return openDatabase(dir, folder);
}

async function visit() {
  const db = openDatabase(dir);
  try {
    return await createSeasonRanker(() => db)(releases, weights);
  } finally {
    db.$client.close();
  }
}

it("keeps the first hour local after upgrading a library with unrecorded ranking history", async () => {
  const old = previousVersion();
  old.insert(kv).values(profile).run();
  old.$client.close();
  const before = Date.now();
  const local = { picks: choosePicks(releases, weights), ranking: "local" };
  expect(await visit()).toEqual(local);
  const upgraded = openDatabase(dir);
  const marker = upgraded.$client
    .prepare("SELECT json_extract(value, '$.upgradedAt') FROM kv WHERE key = 'discover/ranking'")
    .pluck()
    .get();
  upgraded.$client.close();
  const start = z.int().min(before).max(Date.now()).parse(marker);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start + hour - 1);
  expect(await visit()).toEqual(local);
  expect(send).not.toHaveBeenCalled();
  vi.setSystemTime(start + hour);
  expect((await visit()).ranking).toBe("claude");
  expect((await visit()).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(1);
  const reopened = openDatabase(dir);
  try {
    expect(reopened.select().from(kv).all()).toContainEqual(profile);
  } finally {
    reopened.$client.close();
  }
});

it("allows the first eligible visit after upgrading an unused Discover", async () => {
  const old = previousVersion();
  old.insert(kv).values({ key: "history.dropped.1", value: "1" }).run();
  old.$client.close();
  expect((await visit()).ranking).toBe("claude");
  expect(send).toHaveBeenCalledTimes(1);
});

it("retains a known ranking and its original deadline across the upgrade", async () => {
  const old = previousVersion();
  try {
    old.insert(kv).values(profile).run();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() - hour + 60_000);
    const prior = await createSeasonRanker(() => old)(releases, weights);
    expect(prior.ranking).toBe("claude");
    old.$client.close();
    vi.setSystemTime(Date.now() + hour - 1);
    expect(await visit()).toEqual(prior);
    expect(send).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    expect((await visit()).ranking).toBe("claude");
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    if (old.$client.open) old.$client.close();
  }
});

it("never turns an unreadable upgrade hold into an early paid request", async () => {
  const old = previousVersion();
  old
    .insert(kv)
    .values([profile, { key: "discover/ranking", value: '{"upgradedAt":null}' }])
    .run();
  old.$client.close();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 2 * hour);
  expect(await visit()).toEqual({ picks: choosePicks(releases, weights), ranking: "local" });
  expect(send).not.toHaveBeenCalled();
});
