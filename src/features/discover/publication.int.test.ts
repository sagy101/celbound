import { randomBytes } from "node:crypto";
import { comparisonBallots } from "./evaluation/inputs";
import { caseFile, readCapture, windowName } from "./evaluation/pilot-window";
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { hashPassphrase } from "../../lib/passphrase";
import { createEditionCache } from "./edition-cache";
import { loadIdMap } from "../../integrations/idmap/client";
import { currentProfile, dismissedIds, rememberCard, saveProfile } from "./state";
import { editionRevision, editionSnapshot } from "./revision";
import { publicationCredits } from "./publication-credits";
import { watchVersion } from "./watch-cutoff";
import { fan } from "./credit-fixture";
import { series } from "../show/components/catalog-fixture";
import type { FinishVote } from "../show/types";
import { getDiscover, dismissPick } from "./server";
import type { DiscoverData } from "./types";
import fall from "../../../tests/fixtures/discover/fall.json";
import winter from "../../../tests/fixtures/discover/winter.json";
import idMap from "../../../tests/fixtures/discover/id-map.json";

const dir = mkdtempSync(join(tmpdir(), "celbound-publication-"));
beforeAll(async () => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test only"));
  vi.stubEnv("Claude_API_KEY", "fictional-key");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 11));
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

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

it("contrasts one positive genre with an unobserved one only on a current wildcard", () => {
  const mapping = new Map([[fan.id, { tmdbId: fan.tmdbId, season: 1 }]]);
  const card = { ...fan, wildcard: true, why: "A wildcard", genres: ["Sports", "Mystery"] };
  delete card.source;
  const cutoff = {
    version: watchVersion(),
    library: [],
    seeds: [],
    votes: new Map<number, FinishVote>(),
    mapping,
    profile: currentProfile([], Date.now()),
    weights: { "Genre: Mystery": 2, "Tag: Secret": 8 },
  };
  const { publishPick } = publicationCredits(cutoff, mapping);
  expect(publishPick(card)).toEqual({
    ...card,
    contrast: { familiar: "Mystery", different: "Sports" },
  });
  expect(publishPick({ ...card, wildcard: false }).contrast).toBeUndefined();
  expect(publishPick({ ...card, genres: ["Mystery"] }).contrast).toBeUndefined();
  expect(publishPick({ ...card, genres: ["Mystery", "   "] }).contrast).toBeUndefined();
  expect(publishPick({ ...card, genres: ["Mystery", " mystery "] }).contrast).toBeUndefined();
  expect(publishPick({ ...card, genres: ["Sports", "Other"] }).contrast).toBeUndefined();
  for (const value of [-7, 0, 7]) {
    const weights = { ...cutoff.weights, "Genre: Sports": value };
    expect(publicationCredits({ ...cutoff, weights }, mapping).publishPick(card)).toEqual(card);
  }
  expect(publicationCredits(cutoff, new Map(mapping)).publishPick(card)).toEqual(card);
  rememberCard(card.id, card.tmdbId, {});
  const library = [series("Amber", { status: "completed" })];
  const votes = new Map<number, FinishVote>([[1, { choice: "up", revision: 3 }]]);
  expect(publicationCredits({ ...cutoff, library }, mapping).publishPick(card)).toEqual(card);
  expect(publicationCredits({ ...cutoff, votes }, mapping).publishPick(card)).toEqual(card);
  saveProfile(
    [{ key: "discover/dismiss/9", at: Date.now(), features: { "Genre: Sports": 1 }, weight: -2 }],
    Date.now(),
  );
  expect(publicationCredits(cutoff, mapping).publishPick(card)).toEqual(card);
});

it("publishes just the two genre labels on a wildcard without another ranking", async () => {
  const start = Date.now() + 2 * 86400000;
  vi.setSystemTime(start);
  const season = structuredClone(fall);
  for (const anime of season.data.Page.media) anime.genres = ["Mystery", "Sports"];
  const trial = fixture(start, { season });
  trial.releaseModel.resolve();
  saveProfile(
    [{ key: "discover/add/10", at: start, features: { "Genre: Mystery": 1 }, weight: 1 }],
    start,
  );
  const initial = await getDiscover();
  const result = await getDiscover();
  expect(trial.attempts()).toBe(1);
  expect(initial.picks.find((pick) => pick.wildcard)?.contrast).toEqual({
    familiar: "Mystery",
    different: "Sports",
  });
  expect(result.picks.map((pick) => pick.id)).toEqual(initial.picks.map((pick) => pick.id));
  const wildcard = result.picks.find((pick) => pick.wildcard);
  expect(wildcard?.contrast).toEqual({ familiar: "Mystery", different: "Sports" });
  expect(result.picks.filter((pick) => pick.contrast)).toEqual([wildcard]);
});

function fixture(
  start: number,
  {
    newTitles = false,
    localFirst = true,
    season = fall,
    correctSeason = false,
  }: {
    newTitles?: boolean;
    localFirst?: boolean;
    season?: typeof fall;
    correctSeason?: boolean;
  },
) {
  const releaseModel = signal();
  const ranking = signal();
  const releaseCatalog = signal();
  const refreshing = signal();
  const premieres = Array.from({ length: 8 }, (_, i) => ({
    ...fall.data.Page.media[0],
    id: 70000 + i,
    genres: ["Genre " + String(i)],
    averageScore: 100,
    popularity: 100000000,
    episodes: null,
    format: null,
    tags: [],
    studios: { nodes: [] },
    source: null,
  }));
  const links = premieres.map(({ id }) => ({ anilist_id: id, themoviedb_id: { tv: id } }));
  const requests: string[] = [];
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.includes("raw.githubusercontent.com"))
      return Response.json(
        correctSeason
          ? idMap.map((row) => ({
              ...row,
              season: { tmdb: 1 + Math.floor((Date.now() - start) / 86400000) },
            }))
          : [...idMap, ...links],
      );
    if (request.url === "https://graphql.anilist.co/") {
      const { variables } = z
        .object({ variables: z.object({ season: z.string() }) })
        .parse(await request.json());
      if (newTitles && Date.now() >= start + 3600000) {
        refreshing.resolve();
        if (!localFirst) await releaseCatalog.promise;
        if (variables.season === "FALL") {
          const page = fall.data.Page;
          return Response.json({
            data: { Page: { ...page, media: [...page.media, ...premieres] } },
          });
        }
      }
      return Response.json(variables.season === "FALL" ? season : winter);
    }
    expect(request.url).toBe("https://api.anthropic.com/v1/messages");

    const { messages } = z
      .object({ messages: z.tuple([z.object({ content: z.string() })]) })
      .parse(await request.json());
    const { candidates } = z
      .object({ candidates: z.array(z.object({ slot: z.int() })) })
      .parse(JSON.parse(messages[0].content));
    requests.push(messages[0].content);
    ranking.resolve();
    await releaseModel.promise;
    const order = candidates.map((c) => c.slot).reverse();
    return Response.json({
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify({ order }) }],
    });
  };
  vi.stubGlobal("fetch", transport);
  return {
    ranked: ranking.promise,
    refreshing: refreshing.promise,
    releaseModel,
    releaseCatalog,
    requests,
    attempts: () => requests.length,
  };
}

it.each([
  { first: "local", newTitles: false },
  { first: "claude", newTitles: true },
  { first: "local", newTitles: true },
])(
  "keeps both active Discover editions actionable when $first finishes first, added premieres $newTitles",
  async ({ first, newTitles }) => {
    const localFirst = first === "local";
    const start = Date.now() + 2 * 86400000;
    vi.setSystemTime(start);
    const { ranked, refreshing, releaseModel, releaseCatalog, attempts } = fixture(start, {
      newTitles,
      localFirst,
    });
    const cache = createEditionCache<DiscoverData>();
    const visit = () => cache.get(editionRevision(), getDiscover);
    const [a, b] = (await visit()).picks;
    if (!a || !b) throw Error("Missing first edition");
    await dismissPick(a.id, a.tmdbId);
    // The next visit can straddle the public catalog's hourly refresh.
    vi.setSystemTime(start + 3599000);
    const pending = visit();
    await ranked;
    await dismissPick(b.id, b.tmdbId);
    vi.setSystemTime(start + 3600000);
    const latest = visit();
    if (localFirst) {
      await latest;
      if (!newTitles) {
        // Simulate a mapping correction and a removed sequel parent during the overlap.
        rememberCard(70000, 999, {});
        rememberCard(70001, 70001, {}, 999);
      }
    } else await refreshing;
    releaseModel.resolve();
    const delayed = await pending;
    releaseCatalog.resolve();
    const current = await latest;
    expect(delayed.ranking).toBe("claude");
    // A refreshed list can reuse the now-complete ranking. When it arrives
    // first, it must stay local instead of waiting on a different shortlist.
    expect(current.ranking).toBe(localFirst ? "local" : "claude");
    expect(current.picks).toHaveLength(newTitles ? 6 : 5);
    expect(delayed.picks).toHaveLength(4);
    const back = await visit();
    expect(back).toBe(current);
    expect(attempts()).toBe(1);
    const active = new Set([...back.picks, ...delayed.picks].map((c) => c.id));
    if (!localFirst) {
      // All four surviving cards remain actionable alongside a new release.
      expect(active.size).toBe(6);
      expect(back.picks.some(({ id }) => id >= 70000 && id < 70008)).toBe(true);
    } else expect(active.size).toBe(newTitles ? 10 : 5);
    expect(active.has(a.id) || active.has(b.id)).toBe(false);
    if (!newTitles) {
      await expect(dismissPick(70000, 70000)).rejects.toThrow(/reload/i);
      await expect(dismissPick(70001, 70001)).rejects.toThrow(/reload/i);
    }
    for (const card of [...back.picks, ...delayed.picks]) await dismissPick(card.id, card.tmdbId);
    expect((await visit()).picks.some((c) => active.has(c.id))).toBe(false);
    expect(attempts()).toBe(1);
  },
);

it("rejects a stale seasonal dismissal after a background mapping refresh", async () => {
  const start = Date.now() + 2 * 86400000;
  vi.setSystemTime(start);
  fixture(start, { correctSeason: true });
  const [pick] = (await getDiscover()).picks;
  if (!pick) throw Error("Missing first edition");
  vi.setSystemTime(start + 86401000);
  await loadIdMap();
  await expect(dismissPick(pick.id, pick.tmdbId)).rejects.toThrow(/reload/i);
  expect(dismissedIds().size).toBe(0);
});

it.each([false, true])(
  "checks an overlapping pick against its own season after correction · corrected again %s",
  async (again) => {
    const start = Date.now() + 2 * 86400000;
    vi.setSystemTime(start);
    const trial = fixture(start, { correctSeason: true });
    const [a, b] = (await getDiscover()).picks;
    if (!a || !b) throw Error("Missing first edition");
    await dismissPick(a.id, a.tmdbId);
    vi.setSystemTime(start + 86399000);
    const delayed = getDiscover();
    await trial.ranked;
    await dismissPick(b.id, b.tmdbId);
    vi.setSystemTime(start + 86401000);
    const newer = await getDiscover();
    if (again) vi.setSystemTime(Date.now() + 86400000);
    trial.releaseModel.resolve();
    expect((await delayed).picks).toEqual([]);
    expect(newer.picks.length).toBeGreaterThan(1);
    for (const pick of newer.picks) {
      const action = dismissPick(pick.id, pick.tmdbId);
      if (again) await expect(action).rejects.toThrow(/reload/i);
      else await action;
    }
    expect(trial.attempts()).toBe(1);
  },
);

it("freezes the ranking request before a late dismissal and never sends it to the reader", async () => {
  const path = mkdtempSync(join(dir, "private-"));
  const start = Date.now() + 2 * 86400000;
  vi.setSystemTime(start);
  const trial = fixture(start, { localFirst: false });
  vi.stubEnv("DISCOVER_PILOT_DIR", path);
  vi.stubEnv("DISCOVER_MEASUREMENT", "1");
  const files = () =>
    readdirSync(path)
      .filter((name) => caseFile.test(name))
      .map((file) => join(path, file));
  try {
    const [first, second] = (await getDiscover()).picks;
    if (!first || !second) throw Error("Missing picks");
    expect(files()).toHaveLength(0);
    const families = join(dir, "reviewed.json");
    writeFileSync(
      families,
      JSON.stringify({ version: 1, verifiedAt: start, tmdb: [], anilist: [[first.id, 804321]] }),
      { mode: 0o600 },
    );
    vi.stubEnv("DISCOVER_PILOT_FAMILIES", families);
    await dismissPick(first.id, first.tmdbId);
    vi.setSystemTime(start + 250);
    const visit = getDiscover();
    await trial.ranked;
    vi.setSystemTime(start + 500);
    await dismissPick(second.id, second.tmdbId);
    trial.releaseModel.resolve();
    const edition = await visit;
    expect(JSON.stringify(edition)).not.toMatch(/candidates|events|context|weights|cutoff/);
    expect(files()).toHaveLength(1);
    const file = files()[0];
    if (!file) throw Error("Missing case");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const contents = readFileSync(file, "utf8");
    expect(contents).not.toContain(first.title);
    expect(contents).not.toMatch(/https:|fictional-key/);
    const saved = readCapture(contents);
    expect(readdirSync(path)).toHaveLength(2);
    expect(readdirSync(path)).toContain(windowName);
    expect(saved.cases[0]).toMatchObject({
      cutoff: start + 250,
      publishedAt: start + 500,

      events: [{ source: "dismiss", at: start, weight: -2, family: 804321 }],
      stale: [second.id],
    });
    expect(saved.cases[0]?.candidates.find((c) => c.id === second.id)?.anilistAt).toBe(start);
    expect(JSON.stringify(edition)).not.toContain("anilistAt");
    expect(saved.cases[0]?.dismissed).toContain(first.id);
    expect(saved.slots[0]).toContain(second.id);
    const [ballot] = await comparisonBallots(saved);
    expect(JSON.stringify(ballot?.input)).toEqual(trial.requests[0]);
    expect(JSON.stringify([edition, trial.requests])).not.toMatch(/804321|reviewed\.json/);
    expect(trial.attempts()).toBe(1);
    vi.stubEnv("DISCOVER_MEASUREMENT", "0");
    await getDiscover();
    expect(files()).toHaveLength(1);
    vi.stubEnv("DISCOVER_MEASUREMENT", "1");
    vi.setSystemTime(start + 501);
    const next = await getDiscover();
    expect(files()).toHaveLength(2);
    vi.setSystemTime(start + 800);
    const same = await getDiscover();
    expect(files()).toHaveLength(2);
    expect(readdirSync(path)).toHaveLength(3);
    expect(same.picks).toEqual(next.picks);
    expect(trial.attempts()).toBe(1);
    vi.stubEnv("DISCOVER_PILOT_DIR", join(dir, "missing-private-path"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      expect((await getDiscover()).picks).toEqual(next.picks);
      expect(warn).toHaveBeenCalledWith("Discover pilot snapshot unavailable");
      expect(JSON.stringify(warn.mock.calls)).not.toContain(dir);
    } finally {
      warn.mockRestore();
    }
  } finally {
    vi.stubEnv("DISCOVER_PILOT_FAMILIES", undefined);
    vi.stubEnv("DISCOVER_PILOT_DIR", "");
    vi.stubEnv("DISCOVER_MEASUREMENT", "0");
  }
});

async function aliasFixture() {
  vi.setSystemTime(Date.now() + 3 * 86400000);
  const link = (id: number, season = 1, offset = 0) => ({
    anilist_id: id,
    themoviedb_id: { tv: 510 },
    season: { tmdb: season },
    episode_offset: { tmdb: offset },
  });
  const rows = [link(21), link(22), link(23, 1, 12), link(24, 2), link(25), link(25, 2)];
  const fetch = vi.fn(() => Promise.resolve(Response.json(rows)));
  vi.stubGlobal("fetch", fetch);
  await loadIdMap();
  for (const id of [21, 22, 23, 24, 25]) rememberCard(id, 510, { "Genre: Adventure": 1 });
  return { fetch, rows, link };
}

it("withdraws aliases on resume until the verified release changes or expires", async () => {
  const { fetch, rows, link } = await aliasFixture();
  const before = editionRevision();
  await dismissPick(21, 510);
  const hidden = editionSnapshot();
  expect(hidden.revision).not.toBe(before);
  expect(hidden.eligibility.dismissed).toEqual([21, 22]);
  expect(editionSnapshot()).toEqual(hidden);
  expect(fetch).toHaveBeenCalledTimes(1);

  // A corrected start now puts the alias in the next part.
  rows[1] = link(22, 1, 12);
  vi.setSystemTime(Date.now() + 86400000);
  await loadIdMap();
  expect(editionRevision()).not.toBe(hidden.revision);
  expect(editionSnapshot().eligibility.dismissed).toEqual([21]);
  await dismissPick(22, 510);
  expect(editionSnapshot().eligibility.dismissed).toEqual([21, 22, 23]);
  vi.setSystemTime(Date.now() + 2 * 86400000);
  expect(editionSnapshot().eligibility.dismissed).toEqual([21, 22]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("counts overlapping dismissals of one release once without merging other parts", async () => {
  await aliasFixture();
  await dismissPick(21, 510);
  await expect(dismissPick(22, 777)).rejects.toThrow(/changed/);
  await dismissPick(22, 510);
  const weight = () => currentProfile([], Date.now()).weights["Genre: Adventure"];
  expect(weight()).toBe(-2);
  for (const id of [23, 24, 25]) await dismissPick(id, 510);
  expect(weight()).toBe(-8);
});
