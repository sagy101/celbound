import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import fall from "../../../tests/fixtures/discover/fall.json";
import { getDatabase, openDatabase } from "../../db/client";
import { episodes, kv, shows } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
import { researchEvent } from "../research/events";
import { changeResearch, researchStatus } from "../research/store.server";
import { comparisonBallots } from "./evaluation/inputs";
import { freeze } from "./evaluation/snapshot";
import { setEpisodeWatched } from "../show/tracking";
import { getArchive } from "./archive-server";
import { getDiscover } from "./server";
import { watchCutoff } from "./watch-cutoff";
import { currentProfile } from "./state";

const directory = mkdtempSync(join(tmpdir(), "celbound-cutoff-"));
beforeAll(async () => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("DATA_DIR", directory);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test only"));
  vi.stubEnv("Claude_API_KEY", "fictional");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 9, 1) });
});
beforeEach(() => {
  vi.setSystemTime(Date.now() + 2 * 86400000);
  vi.stubEnv("DISCOVER_MEASUREMENT", "0");
  const db = getDatabase();
  db.delete(shows).run();
  db.delete(kv).run();
  const day = "2026-01-01";
  db.insert(shows)
    .values({
      tmdbId: 1,
      name: "Series",
      originalName: "Series",
      overview: "",
      genres: ["Mystery"],
      networks: [],
      tmdbStatus: "Returning Series",
      addedAt: day,
      lastActivityAt: day,
      refreshedAt: day,
    })
    .run();
  for (const id of [101, 102, 103]) {
    db.insert(episodes)
      .values({
        tmdbId: id,
        showId: 1,
        seasonNumber: id === 101 ? 1 : 2,
        episodeNumber: id === 103 ? 2 : 1,
        name: "Entry",
        airDate: day,
      })
      .run();
  }
  setEpisodeWatched(101, true);
  vi.setSystemTime(Date.now() + 100);
});
afterAll(() => {
  getDatabase().$client.close();
  rmSync(directory, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const query = z.object({
  variables: z.union([z.object({ ids: z.array(z.number()) }), z.object({ season: z.string() })]),
});

function catalog(
  change: (ids: number[]) => void,
  {
    linked = false,
    omitted = 0,
    extraSeasons = 0,
    withdrawSecond = false,
    remapArchive = false,
  } = {},
  ballots?: string[],
) {
  let attempts = 0;
  let maps = 0;
  function series(id: number) {
    const title = "Release " + String(id);
    const genre = [1, 12, 22].includes(id)
      ? "Mystery"
      : [2, 11, 21].includes(id)
        ? "Western"
        : "Space";
    const edges = linked && id <= 2 ? [{ relationType: "SEQUEL", node: { id: id + 1 } }] : [];
    return {
      ...fall.data.Page.media[0],
      id,
      title: { english: title, romaji: title },
      genres: [genre],
      format: "TV",
      source: null,
      episodes: null,
      tags: id <= 2 ? [{ name: "Puzzle", rank: id === 1 ? 96 : 52, isMediaSpoiler: false }] : [],
      studios: { nodes: [] },
      relations: { edges },
      averageScore: 80,
      popularity: 1000,
      status: "RELEASING",
      startDate: { year: 2025, month: 1, day: 1 },
    };
  }
  const transport: typeof fetch = async (input, init) => {
    expect(getDatabase().$client.inTransaction).toBe(false);
    const request = new Request(input, init);
    if (request.url.includes("raw.githubusercontent.com")) {
      const ids = [1, 2, 11, 12, 13, 21, 22, 23, ...(linked ? [3] : [])];
      maps++;
      if (withdrawSecond && maps > 1) ids.splice(1, 1);
      const more = Array.from({ length: extraSeasons }, (_, i) => ({
        anilist_id: i + 31,
        themoviedb_id: { tv: 1 },
        season: { tmdb: i + 3 },
      }));
      return Response.json([
        ...more,
        ...ids.map((id) => ({
          anilist_id: id,
          themoviedb_id: { tv: id === 2 ? 1 : remapArchive && maps === 2 && id === 21 ? 521 : id },
          season: { tmdb: id === 2 ? 2 : 1 },
        })),
      ]);
    }
    if (request.url === "https://api.anthropic.com/v1/messages") {
      attempts++;
      if (ballots) {
        const { messages } = z
          .object({ messages: z.tuple([z.object({ content: z.string() })]) })
          .parse(await request.json());
        ballots.push(messages[0].content);
      }
      return Response.json({
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"order":[1,2,3]}' }],
      });
    }
    expect(request.url).toBe("https://graphql.anilist.co/");
    const { variables } = query.parse(await request.json());
    if ("ids" in variables) change(variables.ids);
    const ids =
      "ids" in variables ? variables.ids : variables.season === "FALL" ? [11, 12, 13] : [];
    return Response.json({
      data: {
        Page: {
          media: ids.filter((id) => id !== omitted).map(series),
          pageInfo: { hasNextPage: false },
        },
      },
    });
  };
  vi.stubGlobal("fetch", transport);
  return () => attempts;
}

it.each([false, true])(
  "ranks only reached seasons without exporting when a pending lookup crosses a watch change to %s",
  async (watched) => {
    if (!watched) setEpisodeWatched(102, true);
    let edit = false;
    const attempts = catalog(() => {
      if (!edit) return;
      edit = false;
      setEpisodeWatched(102, watched);
      vi.setSystemTime(Date.now() + 100);
    });
    expect((await getDiscover()).ranking).toBe("claude");
    // Expire both the AniList page and the one-hour ranking window.
    vi.setSystemTime(Date.now() + 3650000);
    const pilot = mkdtempSync(join(directory, "pilot-"));
    vi.stubEnv("DISCOVER_PILOT_DIR", pilot);
    vi.stubEnv("DISCOVER_MEASUREMENT", "1");
    edit = true;
    const corrected = await getDiscover();
    expect.soft(readdirSync(pilot)).toEqual([]);
    const event = currentProfile([], Date.now()).events["library:1"];
    expect.soft(event?.features["Genre: Western"]).toBe(watched ? 1 : undefined);
    expect.soft(corrected.ranking).toBe("claude");
    expect(corrected.picks).toEqual((await getDiscover()).picks);
    expect(attempts()).toBe(2);
  },
);

it.each([false, true])(
  "uses the current taste when season two changes to %s during the archive draw",
  async (watched) => {
    if (!watched) setEpisodeWatched(102, true);
    const attempts = catalog((ids) => {
      if (ids.includes(21)) setEpisodeWatched(102, watched);
    });
    const archive = await getArchive();
    expect(archive[0]?.id).toBe(watched ? 21 : 22);
    expect(archive).toEqual(await getArchive());
    expect(attempts()).toBe(0);
  },
);

it.each([false, true])(
  "reuses a loaded release as a seed or sequel when season two changes to %s",
  async (watched) => {
    if (!watched) setEpisodeWatched(102, true);
    const requested: number[] = [];
    catalog(
      (ids) => {
        requested.push(...ids);
        if (ids.includes(2)) setEpisodeWatched(102, watched);
      },
      { linked: true },
    );
    const edition = await getDiscover();
    expect(edition.sequels.map((c) => c.id)).toEqual([watched ? 3 : 2]);
    expect(edition.picks.map((c) => c.id)).not.toContain(3);
    expect(requested.filter((id) => id === 2)).toHaveLength(1);
  },
);

it("accepts an omitted watched release without losing other evidence or retrying it", async () => {
  setEpisodeWatched(102, true);
  const requests: number[] = [];
  catalog(
    (ids) => {
      requests.push(...ids);
    },
    { omitted: 2 },
  );
  const edition = await getDiscover();
  expect(edition.picks[0]?.why).toBe("Your library favours Mystery");
  expect(requests).toEqual([1, 2]);
});

it("allows retry without spending the cooldown when edits keep reaching new seasons", async () => {
  for (const season of [3, 4, 5]) {
    getDatabase()
      .insert(episodes)
      .values({
        tmdbId: 200 + season,
        showId: 1,
        seasonNumber: season,
        episodeNumber: 1,
        name: "First",
        airDate: "2026-01-01",
      })
      .run();
  }
  const pending = [102, 203, 204, 205];
  const attempts = catalog(
    () => {
      const next = pending.shift();
      if (next) setEpisodeWatched(next, true);
    },
    { extraSeasons: 3 },
  );
  await expect(getDiscover()).rejects.toThrow(/library changed/i);
  expect(attempts()).toBe(0);
  expect((await getDiscover()).ranking).toBe("claude");
  expect(attempts()).toBe(1);
});

it("keeps overlapping traits and the same paid order when an earlier season arrives last", async () => {
  setEpisodeWatched(101, false);
  setEpisodeWatched(102, true);
  const attempts = catalog((ids) => {
    if (ids.length === 1 && ids[0] === 2) setEpisodeWatched(101, true);
  });
  const duringEdit = await getDiscover();
  expect(duringEdit.ranking).toBe("claude");
  const weight = () => currentProfile([], Date.now()).weights["Tag: Puzzle"];
  const first = weight();
  const settled = await getDiscover();
  expect(first).toBeGreaterThan(0);
  expect.soft(weight()).toEqual(first);
  expect(settled.ranking).toBe("claude");
  expect(attempts()).toBe(1);
});

it.each(["season", "archive"])(
  "ignores a withdrawn release before the next %s lookup",
  async (flow) => {
    const requested: number[] = [];
    catalog(
      (ids) => {
        requested.push(...ids);
        if (ids.includes(1)) {
          setEpisodeWatched(102, true);
          vi.setSystemTime(Date.now() + 86400001);
        }
      },
      { withdrawSecond: true },
    );
    if (flow === "season") await getDiscover();
    else await getArchive();
    expect.soft(requested).not.toContain(2);
    expect(currentProfile([], Date.now()).weights["Genre: Western"]).toBeUndefined();
  },
);

it("includes a concurrent watch from another SQLite connection", async () => {
  catalog((ids) => {
    if (!ids.includes(1)) return;
    const other = openDatabase(directory);
    try {
      other.$client.exec("INSERT INTO watch_state VALUES (102,1,'2026-01-01','import')");
    } finally {
      other.$client.close();
    }
  });
  await getDiscover();
  expect(currentProfile([], Date.now()).weights["Genre: Western"]).toBeGreaterThan(0);
});

it("rechecks episode availability across UTC midnight during a lookup", async () => {
  const tomorrow = Date.now() + 86400000;
  getDatabase()
    .$client.prepare("UPDATE episode SET air_date=? WHERE season_number=2")
    .run(new Date(tomorrow).toISOString().slice(0, 10));
  catalog(() => vi.setSystemTime(tomorrow));
  const read = watchCutoff();
  const status = await read(({ library }) => library[0]?.status);
  expect(status).toBe("watching");
});

it.each([true, false])(
  "checks the actual archive draw when the corrected ID stays current · %s",
  async (stable) => {
    catalog(
      (ids) => {
        if (ids.includes(1) || (!stable && ids.includes(21)))
          vi.setSystemTime(Date.now() + 86400001);
      },
      { remapArchive: true },
    );
    const cards = await getArchive();
    expect(cards.find((c) => c.id === 21)?.tmdbId).toBe(stable ? 521 : undefined);
  },
);

it.each([false, true])(
  "replays the ballot sent after a pending lookup crosses a watch change to %s and UTC midnight",
  async (watched) => {
    if (!watched) setEpisodeWatched(102, true);
    const midnight = new Date().setUTCHours(24, 0, 0, 0);
    vi.setSystemTime(midnight - 100);
    changeResearch({
      action: "start",
      revision: researchStatus().revision,
      providers: true,
      interactions: false,
      archive: false,
      days: 90,
    });
    const sent: string[] = [];
    catalog(
      (ids) => {
        if (!ids.includes(1)) return;
        setEpisodeWatched(102, watched);
        vi.setSystemTime(midnight);
      },
      {},
      sent,
    );
    const served = await getDiscover();
    const saved = getDatabase()
      .select()
      .from(kv)
      .all()
      .flatMap(({ key, value }) => {
        if (!key.startsWith("research/event/")) return [];
        const { payload } = researchEvent.parse(JSON.parse(value));
        return payload.kind === "replay" && payload.issue === served.researchPublication
          ? [payload]
          : [];
      });
    const [replay] = saved;
    if (!replay) throw Error("Missing replay for the served edition");
    expect(replay.snapshot.cutoff).toBe(midnight);
    const signal = replay.snapshot.events.find((event) => event.source === "manual");
    expect(signal?.features["Genre: Mystery"]).toBe(1);
    expect(signal?.features["Genre: Western"]).toBe(watched ? 1 : undefined);
    const [ballot] = await comparisonBallots(freeze([replay.snapshot]));
    expect(sent).toEqual([JSON.stringify(ballot?.input)]);
    expect(served.ranking).toBe("claude");
  },
);
