import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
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
  "MAL",
  "before cutoff",
])(
  "checks the full release before publishing when the map refreshes during a visit (%s)",
  async (field) => {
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
            if (field !== "disputed starts") return [link];
            return [link, { ...link, season: { tmdb: refreshed ? 3 : 2 } }];
          }),
        );
      }
      if (request.url === "https://graphql.anilist.co/") {
        if (field === "before cutoff" && Date.now() > start) vi.setSystemTime(start + 86_401_000);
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
    if (field === "unchanged") {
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
    expect(revisit.ranking).toBe(edition.ranking);
    expect(attempts).toBe(1);
  },
);
