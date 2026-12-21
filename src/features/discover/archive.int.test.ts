import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { episodes, kv, shows } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
import { setFinishVote } from "../show/finish-votes";
import { setEpisodeWatched } from "../show/server";
import { loadIdMap } from "../../integrations/idmap/client";
import { researchEvent } from "../research/events";
import { changeResearch, researchStatus } from "../research/store.server";
import { getArchive, publishArchive } from "./archive-server";
import { currentProfile, rememberArchive, rememberCard } from "./state";
import { addDiscoverPick, dismissPick, getDiscover } from "./server";
import fall from "../../../tests/fixtures/discover/fall.json";
import show from "../../../tests/fixtures/tmdb/show.json";

const dir = mkdtempSync(join(tmpdir(), "celbound-archive-"));
const day = "2026-09-01";
beforeAll(async () => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test only"));
  vi.stubEnv("DISCOVER_PILOT_DIR", "");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 10, 15) });
});
beforeEach(() => {
  vi.setSystemTime(Date.now() + 2 * 86400000);
  vi.stubEnv("Claude_API_KEY", "");
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});
afterAll(() => {
  getDatabase().$client.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function track(tmdbId: number, watched = false) {
  const name = "Show " + String(tmdbId);
  const db = getDatabase();
  db.insert(shows)
    .values({
      tmdbId,
      name,
      originalName: name,
      overview: "",
      genres: ["Mystery"],
      networks: [],
      tmdbStatus: tmdbId === 1 ? "Ended" : "Returning Series",
      addedAt: day,
      lastActivityAt: day,
      refreshedAt: day,
    })
    .run();
  if (!watched) return;
  db.insert(episodes)
    .values({
      tmdbId,
      showId: tmdbId,
      seasonNumber: 1,
      episodeNumber: 1,
      name: "First",
      airDate: day,
    })
    .run();
  setEpisodeWatched(tmdbId, true);
}

function series(id: number, genre = "Genre " + String(id)) {
  const title = "Series " + String(id);
  return {
    ...fall.data.Page.media[0],
    id,
    title: { english: title, romaji: title },
    format: "TV",
    genres: [genre],
    tags: [],
    studios: { nodes: [] },
    relations: { edges: [] },
    status: "FINISHED",
    averageScore: 80,
    startDate: { year: 1984, month: 4, day: 5 },
  };
}
const wire = z.object({
  variables: z.union([
    z.object({ ids: z.array(z.int()) }),
    z.object({ season: z.string(), year: z.int() }),
  ]),
});
const current = Array.from({ length: 6 }, (_, i) => series(200 + i));
const next = [series(206)];
function catalog(
  links: (number[] | { tmdbId: number; ids: number[] })[],
  older: ReturnType<typeof series>[],
  duringLookup?: () => void | Promise<void>,
  reclassified?: number,
) {
  const aliases = new Map([
    [104, 103],
    [300, 200],
    [301, 206],
  ]);
  const seeds = links.map((item, i) => {
    const { tmdbId, ids } = Array.isArray(item) ? { tmdbId: i + 1, ids: item } : item;
    track(tmdbId, true);
    aliases.set(i + 1, tmdbId);
    return {
      ...series(i + 1, "Mystery"),
      recommendations: { nodes: ids.map((id) => ({ rating: 1, mediaRecommendation: { id } })) },
    };
  });
  const mapping = [...seeds, ...older, ...current, ...next].map(({ id }) => ({
    anilist_id: id,
    themoviedb_id: { tv: aliases.get(id) ?? id },
    // Current and Upcoming include returning series whose originals are in the archive pool.
    season: { tmdb: [104, 200, 206, reclassified].includes(id) ? 2 : 1 },
  }));
  const batches: number[][] = [];
  const model = vi.fn(() => new Response(null, { status: 503 }));
  const transport: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    if (req.url.includes("raw.githubusercontent.com")) return Response.json(mapping);
    if (req.url === "https://api.anthropic.com/v1/messages") return model();
    expect(req.url).toBe("https://graphql.anilist.co/");
    const { variables } = wire.parse(await req.json());
    if ("season" in variables) {
      const season = variables.season + String(variables.year);
      const media = { FALL2026: current, WINTER2027: next, SPRING2027: [] };
      if (season !== "FALL2026" && season !== "WINTER2027" && season !== "SPRING2027")
        throw Error("Unexpected season");
      return Response.json({
        data: { Page: { media: media[season], pageInfo: { hasNextPage: false } } },
      });
    }
    const { ids } = variables;
    if (ids.some((id) => id >= 100)) {
      batches.push(ids);
      await duringLookup?.();
    }
    const media = [...seeds, ...older].filter((row) => ids.includes(row.id));
    return Response.json({ data: { Page: { media } } });
  };
  vi.stubGlobal("fetch", transport);
  return { batches, model, mapping };
}

it("ties release evidence only to the published archive after both choices", async () => {
  catalog([[100, 101, 102]], [series(100), series(101), series(102)]);
  track(101);
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    days: 90,
    archive: true,
    interactions: false,
    providers: true,
  });
  const cards = await publishArchive();
  expect(cards[0]?.archiveIssue).toBeTruthy();
  const saved = getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all()
    .map(({ value }) => researchEvent.parse(JSON.parse(value)).payload);
  const printed = saved.find((row) => row.kind === "exposure");
  expect(printed).toMatchObject({ section: "archive", observation: { type: "published" } });
  if (printed?.kind !== "exposure") throw Error("Missing publication");
  expect(saved.filter((row) => row.kind === "provider")).toMatchObject([
    {
      issue: printed.issue,
      section: "archive",
      provider: "anilist-archive",
      candidates: cards.map((card) => ({ animeId: card.id, releaseDate: "1984-04-05" })),
    },
  ]);
  expect(cards.map((c) => c.id).sort()).toEqual([100, 102]);
  expect(JSON.stringify(cards)).not.toContain("releaseDate");
});

it("ranks old fan links by taste, keeps seasonal slots actionable and leaves the paid window free", async () => {
  const longRunning = {
    ...series(102, "Mystery"),
    status: "RELEASING",
    startDate: { year: 2026, month: 9, day: 30 },
  };
  const thisQuarter = { ...series(105), startDate: { year: 2026, month: 10, day: 1 } };
  const { model } = catalog(
    [
      [100, 101, 102, 103, 104, 105, 300, 301],
      [106, 107, 108, 109, 110, 111, 112, 113],
    ],
    [
      series(100),
      series(101),
      longRunning,
      series(103),
      series(104),
      thisQuarter,
      ...[106, 107, 108, 109, 110, 111, 112, 113, 300, 301].map((id) => series(id)),
    ],
  );
  track(106);
  const edition = await getDiscover();
  expect(edition.picks).toHaveLength(6);
  expect(edition.upcoming.map((c) => c.id)).toEqual([206]);
  vi.stubEnv("Claude_API_KEY", "fictional");
  const result = await getArchive();
  expect(result[0]).toMatchObject({ id: 102, source: { tmdbId: 1 }, premiere: "30 Sep 2026" });
  expect(result.map((c) => c.tmdbId).sort((a, b) => a - b)).toEqual([
    100, 101, 102, 103, 107, 108, 109, 110, 111, 112, 113,
  ]);
  expect(result.find((c) => c.id === 100)?.premiere).toContain("1984");
  expect(result.some((c) => c.source?.tmdbId === 2)).toBe(true);
  expect(await getArchive()).toEqual(result);
  await dismissPick(102, 102);
  expect((await getArchive()).map((c) => c.id)).not.toContain(102);
  expect(model).not.toHaveBeenCalled();
  await dismissPick(200, 200);
  expect((await getDiscover()).picks.map((c) => c.id)).not.toContain(200);
  expect(model).toHaveBeenCalledOnce();
});

it("credits a shared fan link to the preferred same-name release in both sections", async () => {
  // Two recommendations per section keep each comparison independent of the wildcard slot.
  const liked = [100, 101, 200, 201];
  const neutral = [102, 103, 202, 203];
  const disliked = [105, 106, 204, 205];
  catalog(
    [
      [...neutral, ...disliked],
      [...liked, ...neutral],
      // The lower TMDB ID wins a tied vote even when the provider lists it last.
      { tmdbId: 4, ids: liked },
      { tmdbId: 3, ids: liked },
      disliked,
    ],
    [100, 101, 102, 103, 105, 106].map((id) => series(id)),
  );
  for (const [index, year] of [2019, 2015, 2017, 2013, 2011].entries()) {
    const tmdbId = index + 1;
    getDatabase()
      .update(shows)
      .set({
        name: "Night Train",
        firstAirDate: String(year) + "-04-05",
        tmdbStatus: tmdbId === 2 ? "Returning Series" : "Ended",
      })
      .where(eq(shows.tmdbId, tmdbId))
      .run();
    if (tmdbId !== 2) setFinishVote(tmdbId, tmdbId === 3 || tmdbId === 4 ? "up" : "down", 0);
  }
  for (const cards of [(await getDiscover()).picks, await getArchive()]) {
    for (const [links, tmdbId, title] of [
      [liked, 3, "Night Train (2017)"],
      [neutral, 2, "Night Train (2015)"],
      [disliked, 1, "Night Train (2019)"],
    ] as const) {
      const picks = cards.filter((c) => links.includes(c.id) && !c.wildcard);
      expect(picks.length).toBeGreaterThan(0);
      for (const card of picks)
        expect.soft(card).toMatchObject({
          source: { tmdbId, title },
          why: "Recommended by fans of " + title,
        });
    }
  }
});

it("keeps the pick without linking a source removed while ranking", async () => {
  const { model } = catalog([[200, 201, 202, 203, 204, 205]], []);
  vi.stubEnv("Claude_API_KEY", "fictional");
  model.mockImplementationOnce(() => {
    getDatabase().delete(shows).run();
    return new Response(null, { status: 503 });
  });
  const { picks } = await getDiscover();
  expect(model).toHaveBeenCalledOnce();
  expect(picks).toHaveLength(6);
  for (const card of picks.filter((pick) => !pick.wildcard)) {
    expect(card.source).toBeUndefined();
    expect(card.why).toBe("Recommended by fans");
  }
});

it.each(["unwatch", "remap", "vote", "blank"])(
  "switches only the printed fan credit after a concurrent %s",
  async (change) => {
    const ids = [200, 201, 202, 203, 204, 205];
    const { model, mapping } = catalog([ids, ids], []);
    const { vote } = setFinishVote(1, "up", 0);
    vi.stubEnv("Claude_API_KEY", "fictional");
    model.mockImplementationOnce(() => {
      if (change === "unwatch") setEpisodeWatched(1, false);
      if (change === "vote") setFinishVote(1, "down", vote.revision);
      if (change === "blank")
        getDatabase().update(shows).set({ name: "   " }).where(eq(shows.tmdbId, 1)).run();
      if (change === "remap") {
        const row = mapping.find((m) => m.anilist_id === 1);
        if (!row) throw Error("Missing seed");
        // Already watched and liked, but never a source at the cutoff.
        track(3, true);
        getDatabase().update(shows).set({ tmdbStatus: "Ended" }).where(eq(shows.tmdbId, 3)).run();
        setFinishVote(3, "up", 0);
        row.themoviedb_id.tv = 3;
        vi.setSystemTime(Date.now() + 2 * 86400000);
      }
      return new Response(null, { status: 503 });
    });
    const { picks } = await getDiscover();
    expect(model).toHaveBeenCalledOnce();
    expect(picks.map((c) => c.id).sort((a, b) => a - b)).toEqual(ids);
    for (const card of picks.filter((pick) => !pick.wildcard))
      expect(card).toMatchObject({
        source: { tmdbId: 2, title: "Show 2" },
        why: "Recommended by fans of Show 2",
      });
  },
);

it("withholds a series added to the library during the archive request", async () => {
  catalog([[100, 101]], [series(100), series(101)], () => {
    track(100);
  });
  expect((await getArchive()).map((c) => c.id)).toEqual([101]);
});

it("requests at most one additional page of fifty releases across watched seeds", async () => {
  const ids = Array.from({ length: 64 }, (_, i) => 400 + i);
  const links = Array.from({ length: 8 }, (_, i) => ids.slice(i * 8, i * 8 + 8));
  const { batches } = catalog(
    links,
    ids.map((id) => series(id)),
  );
  const cards = await getArchive();
  expect(batches).toHaveLength(1);
  expect(batches[0]?.length).toBeLessThanOrEqual(50);
  expect(cards.length).toBeGreaterThan(6);
});

it("keeps the published season actionable after a failed archive page", async () => {
  catalog([[100]], [series(100)], () => {
    throw new Error("Archive fixture unavailable");
  });
  const edition = await getDiscover();
  expect(edition.picks).toHaveLength(6);
  await expect(getArchive()).rejects.toThrow();
  await dismissPick(200, 200);
  expect((await getDiscover()).picks.map((c) => c.id)).not.toContain(200);
});

it.each([false, true])(
  "keeps both archive draws actionable when the earlier draw arrives last, shared genre %s",
  async (shared) => {
    const { began, hold, release } = delayFirstPage();
    const older = shared
      ? [400, 401, 402].map((id) => series(id, "Adventure"))
      : Array.from({ length: 100 }, (_, i) => series(400 + i));
    catalog([], older, hold);
    const pending = getArchive();
    await began;
    vi.setSystemTime(Date.now() + (shared ? 3600001 : 7 * 86400000));
    if (shared) catalog([], older.slice(1));
    const newer = await getArchive();
    release();
    const earlier = await pending;
    expect(new Set([...earlier, ...newer].map((card) => card.id)).size).toBe(shared ? 3 : 100);
    for (const card of [...earlier, ...newer]) await dismissPick(card.id, card.tmdbId);
  },
);

function delayFirstPage() {
  let start!: () => void;
  let release!: () => void;
  const began = new Promise<void>((resolve) => {
    start = resolve;
  });
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = true;
  function hold() {
    if (!first) return;
    first = false;
    start();
    return wait;
  }
  return { began, hold, release };
}

it("keeps a newly archived show's actions when the previous quarter returns last", async () => {
  vi.setSystemTime(Date.UTC(2026, 11, 31, 23, 59, 59));
  const { began, hold, release } = delayFirstPage();
  // 300 is the original of seasonal listing 200. Only the January reader can see it here.
  catalog([], [series(101), series(300)], hold);
  const december = getArchive();
  await began;
  vi.setSystemTime(Date.UTC(2027, 0, 1, 0, 0, 1));
  const january = await getArchive();
  release();
  expect((await december).map((c) => c.id)).toEqual([101]);
  expect(january.map((c) => c.id)).toContain(300);
  await dismissPick(300, 200);
  expect((await getArchive()).map((c) => c.id)).toEqual([101]);
});

it.each(["Add", "Dismiss", "Dismiss after restart"])(
  "rejects archive %s when the release moves to a later season on the same TV series",
  async (action) => {
    const older = [series(100), series(101)];
    catalog([], older);
    expect((await getArchive()).map((card) => card.id)).toContain(100);
    vi.setSystemTime(Date.now() + 86400001);
    catalog([], older, undefined, 100);
    if (action === "Dismiss after restart") {
      await getDiscover();
      vi.resetModules();
      const persisted = await import("./state");
      expect(() => {
        persisted.dismissPick(100, 100);
      }).toThrow(/changed/);
      persisted.dismissPick(101, 101);
      return;
    }
    await loadIdMap();
    if (action === "Add") {
      vi.stubEnv("TMDB_API_TOKEN", "fixture");
      vi.stubGlobal("fetch", (url: URL) => {
        expect(url.pathname).toBe("/3/tv/100");
        return Promise.resolve(
          Response.json({ ...show, id: 100, name: "Series 100", seasons: [] }),
        );
      });
      await expect(addDiscoverPick(100, 100)).rejects.toThrow(/changed/);
      expect(getDatabase().select().from(shows).all()).toEqual([]);
    } else {
      await expect(dismissPick(100, 100)).rejects.toThrow(/changed/);
    }
    expect(currentProfile([], Date.now()).events).toEqual({});
    await dismissPick(101, 101);
  },
);

it.each(["withdrawn", "later season"])(
  "respects a refreshed map after a late page, %s",
  async (kind) => {
    const { began, hold, release } = delayFirstPage();
    catalog([], [series(100)], hold);
    await loadIdMap();
    vi.setSystemTime(Date.now() + 86400000 - 1000);
    const pending = getArchive();
    await began;
    vi.setSystemTime(Date.now() + 2000);
    const updated = kind === "withdrawn" ? [series(101)] : [series(100), series(101)];
    catalog([], updated, undefined, 100);
    const current = await getArchive();
    release();
    expect(await pending).toEqual([]);
    expect(current.map((a) => a.id)).toEqual([101]);
    await dismissPick(101, 101);
    await expect(dismissPick(100, 100)).rejects.toThrow(/changed/);
  },
);

it.each([true, false])(
  "rejects conflicting releases regardless of order, first valid %s",
  async (valid) => {
    const a = series(100);
    const conflict = { ...a, status: "CANCELLED" };
    const rows = valid ? [a, conflict] : [conflict, a];
    catalog([], [...rows, series(101), series(101)]);
    const result = await getArchive();
    expect(result.map((c) => c.id)).toEqual([101]);
    await expect(dismissPick(100, 100)).rejects.toThrow(/changed/);
  },
);

it("keeps corrected archive and seasonal targets when the old seasonal listing arrives last", async () => {
  const january = Date.UTC(2028, 0, 1);
  const { began, hold, release } = delayFirstPage();
  const transport: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    if (req.url.includes("raw.githubusercontent.com")) {
      const latest = Date.now() >= january;
      const ids = latest ? [100, 101, 103] : [100, 101, 102, 103];
      return Response.json(
        ids.map((id) => ({
          anilist_id: id,
          themoviedb_id: { tv: latest && id < 102 ? id + 1000 : id },
          season: { tmdb: 1 },
        })),
      );
    }
    if (req.url === "https://api.themoviedb.org/3/tv/1100")
      return Response.json({
        id: 1100,
        name: "Corrected",
        original_name: "Corrected",
        first_air_date: "1984-04-05",
        poster_path: null,
        backdrop_path: null,
        overview: "",
        status: "Ended",
        genres: [],
        networks: [],
        seasons: [],
      });
    expect(req.url).toBe("https://graphql.anilist.co/");
    const { variables } = wire.parse(await req.json());
    if ("season" in variables && variables.season === "FALL") await hold();
    const ids =
      "ids" in variables
        ? variables.ids
        : variables.season === "FALL"
          ? [100, 102, 103]
          : variables.season === "WINTER"
            ? [101]
            : [];
    const media = ids.map((id) => series(id));
    return Response.json({ data: { Page: { media, pageInfo: { hasNextPage: false } } } });
  };
  vi.stubGlobal("fetch", transport);
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  vi.setSystemTime(january - 86400000);
  await loadIdMap();
  vi.setSystemTime(january - 1000);
  const december = getDiscover();
  await began;
  vi.setSystemTime(january + 1000);
  const current = await getDiscover();
  const archive = await getArchive();
  release();
  const earlier = await december;
  expect(current.picks).toMatchObject([{ id: 101, tmdbId: 1101 }]);
  expect(archive).toContainEqual(expect.objectContaining({ id: 100, tmdbId: 1100 }));
  await expect(addDiscoverPick(1100, 100)).resolves.toMatchObject({ inserted: true });
  expect(earlier.picks.map((card) => card.id)).toEqual([103]);
  expect(earlier.upcoming).toEqual([]);
  await dismissPick(101, 1101);
  await dismissPick(103, 103);
  await expect(dismissPick(102, 102)).rejects.toThrow(/changed/);
});

it.each([
  { action: "Add", refresh: "map" },
  { action: "Dismiss", refresh: "map" },
  { action: "Dismiss", refresh: "map and restart" },
  { action: "Dismiss", refresh: "map and expiry" },
  { action: "Add", refresh: "seasonal publication" },
  { action: "Dismiss", refresh: "seasonal publication and restart" },
])(
  "checks archive $action after $refresh before the next archive publishes",
  async ({ action, refresh }) => {
    const start = Math.max(Date.UTC(2028, 11, 1), Date.now());
    vi.setSystemTime(start);
    const restart = refresh.endsWith("restart");
    const expired = refresh.endsWith("expiry");
    const updateMap = async () => {
      vi.setSystemTime(start + 86400000 + 1000);
      if (refresh.startsWith("map")) await loadIdMap();
      else await getDiscover();
    };
    const crosswalk = vi.fn(() => {
      const latest = Date.now() >= start + 86400000;
      return Response.json(
        (latest ? [100, 101] : [100, 101, 102]).map((id) => ({
          anilist_id: id,
          themoviedb_id: { tv: latest && id === 100 ? 1100 : id },
          season: { tmdb: 1 },
        })),
      );
    });
    const transport: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      if (req.url.includes("raw.githubusercontent.com")) return crosswalk();
      if (req.url.startsWith("https://api.themoviedb.org/3/tv/")) {
        const id = Number(req.url.split("/").at(-1));
        if (id === 100) await updateMap();
        return Response.json({ ...show, id, seasons: [] });
      }
      expect(req.url).toBe("https://graphql.anilist.co/");
      const { variables } = wire.parse(await req.json());
      const media = "ids" in variables ? variables.ids.map((id) => series(id)) : [];
      return Response.json({ data: { Page: { media, pageInfo: { hasNextPage: false } } } });
    };
    vi.stubGlobal("fetch", transport);
    vi.stubEnv("TMDB_API_TOKEN", "fixture");
    await loadIdMap();
    vi.setSystemTime(start + 86400000 - 1000);
    const cards = await getArchive();
    expect(cards.map((c) => c.tmdbId).sort((a, b) => a - b)).toEqual([100, 101, 102]);

    // The old archive is still on screen. No new archive has published.
    if (action === "Add") {
      await expect(addDiscoverPick(100, 100)).rejects.toThrow(/changed/);
      expect(getDatabase().select().from(shows).all()).toEqual([]);
      await expect(addDiscoverPick(101, 101)).resolves.toMatchObject({ inserted: true });
    } else {
      await updateMap();
      // A restarted server shares the persisted pointers but has an empty catalog cache.
      if (restart) vi.resetModules();
      if (refresh === "seasonal publication and restart") {
        const persisted = await import("./state");
        expect(() => {
          persisted.dismissPick(100, 100);
        }).toThrow(/changed/);
      }
      if (expired) vi.setSystemTime(Date.now() + 2 * 86400000);
      const hide = restart ? (await import("./server")).dismissPick : dismissPick;
      await expect(hide(100, 100)).rejects.toThrow(/changed/);
      await expect(hide(102, 102)).rejects.toThrow(/changed/);
      await hide(101, 101);
    }
    expect(Object.keys(currentProfile([], Date.now()).events)).toEqual([
      action === "Add" ? "discover/add/101" : "discover/dismiss/101",
    ]);
    expect(crosswalk).toHaveBeenCalledTimes(restart || expired ? 3 : 2);
    expect((await getArchive()).map((c) => [c.id, c.tmdbId])).toEqual([[100, 1100]]);
  },
);

it("keeps corrected archive actions available behind an older seasonal pointer", async () => {
  const ids = [100, 101];
  for (const id of ids) rememberCard(id, id, { old: 1 });
  const corrected = ids.map((id) => ({ id, tmdbId: id + 1000, features: { latest: 1 } }));
  rememberArchive(corrected);
  const transport: typeof fetch = (input, init) => {
    const req = new Request(input, init);
    if (req.url.includes("raw.githubusercontent.com"))
      return Promise.resolve(
        Response.json(
          corrected.map(({ id, tmdbId }) => ({
            anilist_id: id,
            themoviedb_id: { tv: tmdbId },
            season: { tmdb: 1 },
          })),
        ),
      );
    expect(req.url).toBe("https://api.themoviedb.org/3/tv/1101");
    return Promise.resolve(Response.json({ ...show, id: 1101, seasons: [] }));
  };
  vi.stubGlobal("fetch", transport);
  vi.stubEnv("TMDB_API_TOKEN", "fixture");
  await loadIdMap();
  await expect(dismissPick(100, 100)).rejects.toThrow(/changed/);
  await dismissPick(100, 1100);
  await expect(addDiscoverPick(1101, 101)).resolves.toMatchObject({ inserted: true });
  const feedback = currentProfile([], Date.now()).events;
  expect(feedback["discover/dismiss/100"]?.features).toEqual({ latest: 1 });
  expect(feedback["discover/add/1101"]?.features).toEqual({ latest: 1 });
});

it("rejects a withdrawn public sequel but keeps local and unchanged sequels dismissible", async () => {
  track(103);
  getDatabase()
    .update(shows)
    .set({
      name: "Series 103",
      firstAirDate: "1984-04-05",
      genres: ["Animation"],
    })
    .run();
  track(1, true);
  const ids = [101, 102, 103];
  const seed = {
    ...series(1),
    relations: { edges: ids.map((id) => ({ relationType: "SEQUEL", node: { id } })) },
  };
  const sequels = ids.map((id) => ({ ...series(id), status: "RELEASING" }));
  const start = Date.now();
  const transport: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    if (req.url.includes("raw.githubusercontent.com"))
      return Response.json(
        (Date.now() === start ? [1, 101, 102] : [1, 102]).map((id) => ({
          anilist_id: id,
          themoviedb_id: { tv: id },
          season: { tmdb: 1 },
        })),
      );
    expect(req.url).toBe("https://graphql.anilist.co/");
    const { variables } = wire.parse(await req.json());
    const media = "ids" in variables ? [seed] : sequels;
    return Response.json({ data: { Page: { media, pageInfo: { hasNextPage: false } } } });
  };
  vi.stubGlobal("fetch", transport);
  expect((await getDiscover()).sequels.map((c) => c.id)).toEqual(ids);
  vi.setSystemTime(start + 86400000);
  await getArchive();
  await expect(dismissPick(101, 101)).rejects.toThrow(/changed/);
  await dismissPick(102, 102);
  await dismissPick(103, 103);
  const feedback = currentProfile([], Date.now()).events;
  expect(feedback["discover/dismiss/101"]).toBeUndefined();
  expect(feedback["discover/dismiss/102"]?.weight).toBe(-2);
  expect(feedback["discover/dismiss/103"]?.weight).toBe(-2);
});
