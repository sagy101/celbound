import { editionRevision } from "../features/discover/revision";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../db/client";
import { episodes, shows } from "../db/schema";
import { hashPassphrase } from "../lib/passphrase";
import { getDiscover, dismissPick } from "../features/discover/server";
import { getTrackedAirtimes, saveAirtimes } from "../features/discover/airtimes";
import { getShow, setEpisodeWatched, setManualStatus } from "../features/show/server";
import { parseLineup } from "../integrations/anilist/client";
import { buildIdMap } from "../integrations/idmap/client";
import fall from "../../tests/fixtures/discover/fall.json";
import winter from "../../tests/fixtures/discover/winter.json";
import seeds from "../../tests/fixtures/discover/seeds.json";
import idMap from "../../tests/fixtures/discover/id-map.json";
const dir = mkdtempSync(join(tmpdir(), "tracktv-discover-test-")),
  day = "2026-12-13",
  tmdbId = 840002;
beforeAll(async () => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("Claude_API_KEY", "");
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test-only login"));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(day + "T10:00:00Z"));
  getDatabase()
    .insert(shows)
    .values({
      tmdbId,
      name: "House of Lost Sounds",
      originalName: "Oto no Wasureno",
      overview: "",
      tmdbStatus: "Returning Series",
      genres: ["Animation"],
      networks: [],
      addedAt: day,
      lastActivityAt: day,
      refreshedAt: day,
    })
    .run();
  getDatabase()
    .insert(episodes)
    .values({
      tmdbId: 99991,
      showId: tmdbId,
      seasonNumber: 1,
      episodeNumber: 25,
      name: "First",
      airDate: day,
      active: true,
    })
    .run();
  setEpisodeWatched(99991, true);
});
afterAll(() => {
  getDatabase().$client.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
function publicCatalog(onRanking?: () => void) {
  const wire = z.object({
    variables: z.object({ ids: z.array(z.number()).optional(), season: z.string().optional() }),
  });
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const req = new Request(input, init);
    if (req.url.includes("raw.githubusercontent.com")) return Response.json(idMap);
    if (onRanking && req.url === "https://api.anthropic.com/v1/messages") {
      onRanking();
      return new Response(null, { status: 503 });
    }
    expect(req.url).toBe("https://graphql.anilist.co/");
    const { ids, season } = wire.parse(await req.json()).variables;
    if (ids)
      return Response.json({
        data: { Page: { media: seeds.data.Page.media.filter((m) => ids.includes(m.id)) } },
      });
    return Response.json(season === "FALL" ? fall : winter);
  });
  vi.stubGlobal("fetch", transport);
  return transport;
}
it("builds a mapped seasonal edition from fictional releases, links a tracked sequel, and persists preference changes", async () => {
  const transport = publicCatalog(),
    edition = await getDiscover();
  expect(edition.season).toBe("Fall 2026");
  expect(edition.sequels).toContainEqual(
    expect.objectContaining({
      id: 910002,
      tmdbId,
      inLibrary: true,
      why: "Sequel to House of Lost Sounds",
    }),
  );
  expect(edition.upcoming.length).toBeGreaterThan(2);
  const pick = edition.picks[0];
  if (!pick) throw new Error("Missing pick");
  expect(pick.why).not.toBe("");
  const revision = editionRevision();
  await dismissPick(pick.id, pick.tmdbId);
  const changed = editionRevision();
  expect(changed).not.toBe(revision);
  await dismissPick(pick.id, pick.tmdbId);
  expect(editionRevision()).toBe(changed);
  const fetches = transport.mock.calls.length;
  const after = await getDiscover();
  expect(after.picks.map((c) => c.id)).not.toContain(pick.id);
  await dismissPick(pick.id, pick.tmdbId);
  expect(editionRevision()).toBe(changed);
  expect(transport).toHaveBeenCalledTimes(fetches);
  await expect(dismissPick(-2, -2)).rejects.toThrow();
  await expect(dismissPick(43210, 43210)).rejects.toThrow(/reload/i);
});
it("uses an exact mapped date and episode for calendar times", () => {
  const anime = parseLineup(seeds).media.find((m) => m.id === 930005);
  const show = getShow(tmdbId);
  if (!anime || !show) throw new Error("Missing seed fixture");
  const at = Date.parse(day + "T15:00:00Z") / 1000;
  saveAirtimes([{ ...anime, nextAiring: { episode: 1, airingAt: at } }], buildIdMap(idMap), [show]);
  expect(getTrackedAirtimes()).toEqual({ "99991": at });
  saveAirtimes(
    [{ ...anime, nextAiring: { episode: 1, airingAt: at + 86400 } }],
    buildIdMap(idMap),
    [show],
  );
  expect(getTrackedAirtimes()).toEqual({});
});

it("excludes a sequel if the parent was dropped while ranking was pending", async () => {
  vi.stubEnv("Claude_API_KEY", "fictional-model-key");
  const drop = vi.fn(() => {
    setManualStatus(tmdbId, "dropped");
  });
  publicCatalog(drop);
  try {
    const updated = await getDiscover();
    expect(drop).toHaveBeenCalledOnce();
    expect(updated.sequels.map((s) => s.id)).not.toContain(910002);
  } finally {
    setManualStatus(tmdbId, null);
    vi.stubEnv("Claude_API_KEY", "");
  }
});

it("does not request a watched sequel twice when building a multi-part library", async () => {
  const firstPart = 930006;
  const secondPart = 930005;
  const sequel = 910002;
  const show = seeds.data.Page.media.find((a) => a.id === secondPart);
  if (!show) throw Error("Missing second part");
  const previous = {
    ...show,
    id: firstPart,
    relations: { edges: [{ relationType: "SEQUEL", node: { id: secondPart } }] },
  };
  getDatabase()
    .insert(episodes)
    .values({
      tmdbId: 99992,
      showId: tmdbId,
      seasonNumber: 1,
      episodeNumber: 1,
      name: "Opening",
      airDate: day,
      active: true,
    })
    .run();
  setEpisodeWatched(99992, true);
  vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
  const requested: number[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.url.includes("raw.githubusercontent.com"))
      return Response.json([
        ...idMap,
        { anilist_id: firstPart, themoviedb_id: { tv: tmdbId }, season: { tmdb: 1 } },
      ]);
    const { ids, season } = z
      .object({
        variables: z.object({ ids: z.array(z.number()).optional(), season: z.string().optional() }),
      })
      .parse(await req.json()).variables;
    if (!ids) return Response.json(season === "FALL" ? fall : winter);
    requested.push(...ids);
    return Response.json({
      data: {
        Page: { media: [previous, ...seeds.data.Page.media].filter((m) => ids.includes(m.id)) },
      },
    });
  });
  const { sequels } = await getDiscover();
  expect(sequels.map((s) => s.id)).toContain(sequel);
  expect(requested.filter((id) => id === secondPart)).toEqual([secondPart]);
  expect(requested).toContain(firstPart);
});
