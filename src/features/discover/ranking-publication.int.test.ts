import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
import { buildIdMap } from "../../integrations/idmap/client";
import { coordinates } from "./release";
import { dismissedIds, rememberCard } from "./state";
import { getDiscover, dismissPick } from "./server";
import fall from "../../../tests/fixtures/discover/fall.json";
import winter from "../../../tests/fixtures/discover/winter.json";
import idMap from "../../../tests/fixtures/discover/id-map.json";

const dir = mkdtempSync(join(tmpdir(), "celbound-recheck-"));
beforeAll(async () => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test only"));
  vi.stubEnv("Claude_API_KEY", "fictional");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 10, 11) });
});
afterEach(() => {
  getDatabase().delete(kv).run();
  vi.unstubAllGlobals();
});
afterAll(() => {
  getDatabase().$client.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it.each([
  "unchanged",
  "one survivor",
  "season",
  "offset",
  "disputed starts",
  "reversed before cutoff",
  "reversed during ranking",
  "MAL",
  "before cutoff",
])(
  "checks the full release before publishing when the map refreshes during a visit (%s)",
  async (field) => {
    const reverse = field.startsWith("reversed");
    const beforeCutoff = field.endsWith("before cutoff");
    const start = Date.now() + 2 * 86_400_000;
    vi.setSystemTime(start);
    let survivor: number | null = null;
    let reads = 0;
    let attempts = 0;
    const send: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.url.includes("raw.githubusercontent.com")) {
        const refreshed = ++reads > 1;
        return Response.json(
          idMap.flatMap((entry, index) => {
            const changedSeason =
              field === "season" ||
              field === "before cutoff" ||
              (field === "one survivor" && entry.anilist_id !== survivor);
            const link = {
              ...entry,
              mal_id: 30000 + index + (refreshed && field === "MAL" ? 100 : 0),
              season: {
                tmdb: refreshed && changedSeason ? 3 : 1,
              },
              episode_offset: { tmdb: refreshed && field === "offset" ? 13 : 0 },
            };
            if (reverse) {
              const starts = [link, { ...link, episode_offset: { tmdb: 12 } }];
              return refreshed ? starts.toReversed() : starts;
            }
            if (field !== "disputed starts") return [link];
            return [link, { ...link, season: { tmdb: refreshed ? 3 : 2 } }];
          }),
        );
      }
      if (request.url === "https://graphql.anilist.co/") {
        if (beforeCutoff && Date.now() > start) vi.setSystemTime(start + 86_401_000);
        const { variables } = z
          .object({ variables: z.object({ season: z.string() }) })
          .parse(await request.json());
        return Response.json(variables.season === "FALL" ? fall : winter);
      }
      expect(request.url).toBe("https://api.anthropic.com/v1/messages");
      attempts++;
      const { messages } = z
        .object({ messages: z.tuple([z.object({ content: z.string() })]) })
        .parse(await request.json());
      const { candidates } = z
        .object({ candidates: z.array(z.object({ slot: z.int() })) })
        .parse(JSON.parse(messages[0].content));
      const order = candidates.map((c) => c.slot).reverse();
      vi.setSystemTime(start + 86_401_000);
      return Response.json({
        stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify({ order }) }],
      });
    };
    vi.stubGlobal("fetch", send);
    const [first, second] = (await getDiscover()).picks;
    if (!first || !second) throw Error("Missing picks");
    survivor = second.id;
    await dismissPick(first.id, first.tmdbId);
    vi.setSystemTime(start + 86_399_000);
    const edition = await getDiscover();
    expect(reads).toBe(2);
    if (field === "unchanged" || reverse) {
      expect(edition.picks.length).toBeGreaterThan(1);
      expect(edition.ranking).toBe("claude");
    } else {
      expect(edition.picks.map((p) => p.id)).toEqual(field === "one survivor" ? [survivor] : []);
      expect(edition.ranking).toBe("local");
    }
    if (field === "before cutoff") {
      expect(attempts).toBe(0);
      return;
    }
    const revisit = await getDiscover();
    expect(revisit.picks.length).toBeGreaterThan(1);
    expect(revisit.ranking).toBe(field === "reversed during ranking" ? "local" : edition.ranking);
    expect(attempts).toBe(1);
  },
);

it.each([
  "reversed",
  "offset",
  "season zero",
  "duplicate",
  "TV change",
  "malformed",
  "extra field",
] as const)("rechecks a persisted disputed dismissal after restart (%s)", async (change) => {
  const row = (season: number | null, offset: number) => ({
    anilist_id: 880107,
    mal_id: 881107,
    themoviedb_id: { tv: 882107 },
    season: { tmdb: season },
    episode_offset: { tmdb: offset },
  });
  const rows = [row(2, 12), row(null, 8), row(0, 8), row(2, 0), row(2, 0)];
  const link = buildIdMap(rows).get(880107);
  if (!link?.disputedStarts) throw Error("Missing disputed starts");
  let saved = coordinates(link);
  if (change === "malformed") saved = "{";
  if (change === "extra field") saved = saved?.replace("{", '{"future":1,');
  rememberCard(880107, 882107, {}, undefined, false, saved);
  if (change === "offset") rows[0] = row(2, 13);
  if (change === "season zero") rows[1] = row(0, 8);
  if (change === "duplicate") rows.pop();
  if (change === "TV change") for (const entry of rows) entry.themoviedb_id.tv++;
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(rows.toReversed())));
  vi.resetModules();
  const server = await import("./server");
  const action = server.dismissPick(880107, 882107);
  if (change === "reversed") await action;
  else await expect(action).rejects.toThrow(/reload/i);
  expect([...dismissedIds()]).toEqual(change === "reversed" ? [880107] : []);
});
