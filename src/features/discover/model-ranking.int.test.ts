import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { hashPassphrase } from "../../lib/passphrase";
import { getDiscover, dismissPick } from "./server";
import fall from "../../../tests/fixtures/discover/fall.json";
import winter from "../../../tests/fixtures/discover/winter.json";
import idMap from "../../../tests/fixtures/discover/id-map.json";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

it("uses real taste events to start ranking, keeps unpaid Discover working and respects dismissals while waiting", async () => {
  const directory = mkdtempSync(join(tmpdir(), "claude-discover-"));
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("DATA_DIR", directory);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test only"));
  vi.stubEnv("Claude_API_KEY", "fictional-key");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T15:00Z"));
  let modelRequests = 0;
  const hold = deferred<Response>();
  const requested = deferred<number[]>();
  const send = vi.fn<typeof fetch>(async (input, init) => {
    const req = new Request(input, init);
    if (req.url.includes("raw.githubusercontent.com")) return Response.json(idMap);
    if (req.url === "https://graphql.anilist.co/") {
      const vars = z
        .object({ variables: z.object({ season: z.string() }) })
        .parse(await req.json()).variables;
      return Response.json(vars.season === "FALL" ? fall : winter);
    }
    expect(req.url).toBe("https://api.anthropic.com/v1/messages");
    modelRequests++;
    expect(getDatabase().$client.inTransaction).toBe(false);
    const envelope = z
      .object({ messages: z.tuple([z.object({ content: z.string() })]) })
      .parse(await req.json());
    const slots = z
      .object({ candidates: z.array(z.object({ slot: z.int() })) })
      .parse(JSON.parse(envelope.messages[0].content));
    requested.resolve(slots.candidates.map((c) => c.slot));
    return hold.promise;
  });
  vi.stubGlobal("fetch", send);
  try {
    const first = await getDiscover();
    expect(first.ranking).toBe("local");
    expect(modelRequests).toBe(0);
    const a = first.picks[0];
    if (!a) throw Error("missing fixture picks");
    await dismissPick(a.id, a.tmdbId);
    vi.stubEnv("Claude_API_KEY", "");
    const b = (await getDiscover()).picks[0];
    if (!b) throw Error("missing second edition");
    vi.stubEnv("Claude_API_KEY", "fictional-key");
    const pending = getDiscover();
    const slots = await requested.promise;
    await dismissPick(b.id, b.tmdbId);
    hold.resolve(
      Response.json({
        stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify({ order: slots }) }],
      }),
    );
    const edition = await pending;
    expect(edition.ranking).toBe("claude");
    expect(edition.picks.some((p) => p.id === a.id || p.id === b.id)).toBe(false);
    expect(JSON.stringify(edition)).not.toMatch(/fictional-key|preferences|features|recommendedBy/);
    expect(modelRequests).toBe(1);
    const revisited = await getDiscover();
    expect(revisited.picks.some((p) => p.id === a.id || p.id === b.id)).toBe(false);
    expect(revisited.ranking).toBe("claude");
    expect(modelRequests).toBe(1);
  } finally {
    getDatabase().$client.close();
    rmSync(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
