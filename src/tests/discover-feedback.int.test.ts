import { DatabaseSync } from "node:sqlite";
import { changeResearch, researchStatus } from "../features/research/store.server";
import { outcomes } from "../features/discover/measurement/outcomes";
import { recordView, registerIssue } from "../features/discover/measurement/exposure";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { getDatabase } from "../db/client";
import { kv, shows, watchStates } from "../db/schema";
import { hashPassphrase } from "../lib/passphrase";
import { addDiscoverPick, dismissPick, getDiscover } from "../features/discover/server";
import {
  rememberArchive,
  rememberCard,
  saveProfile,
  expireCards,
} from "../features/discover/state";
import { observations } from "../features/discover/library-taste";
import { buildIdMap } from "../integrations/idmap/client";
import { hiddenPicks, makeEdition } from "../features/discover/edition";
import { parseLineup } from "../integrations/anilist/client";
import {
  addShow,
  removeShow,
  getShow,
  listLibrary,
  markUpTo,
  setEpisodeWatched,
  setManualStatus,
  setSeasonWatched,
} from "../features/show/server";
import { watchProvenance } from "../features/show/watch-provenance";
import { undoWatchChange } from "../features/show/watch-undo";
import fall from "../../tests/fixtures/discover/fall.json";
import show from "../../tests/fixtures/tmdb/show.json";
import season from "../../tests/fixtures/tmdb/season.json";

const dir = mkdtempSync(join(tmpdir(), "celbound-feedback-"));
const tv = 10;
const mapping = new Map([
  [1, { tmdbId: tv, season: 1 }],
  [2, { tmdbId: tv, season: 1 }],
  [3, { tmdbId: tv, season: 1, offset: 12 }],
  [4, { tmdbId: 40, season: 1 }],
]);
function anime(id: number) {
  const sample = parseLineup(fall).media[0];
  if (!sample) throw Error("Missing fixture");
  return { ...sample, id, status: "RELEASING", title: "Series " + String(id) };
}
beforeAll(async () => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("Claude_API_KEY", "");
  vi.stubEnv("TMDB_API_TOKEN", "fictional");
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("APP_PASSPHRASE_HASH", await hashPassphrase("test-only login"));
  vi.stubGlobal("fetch", (url: URL | string) => {
    if (String(url).includes("Fribb/"))
      return Promise.resolve(
        Response.json(
          [...mapping].map(([id, m]) => ({
            anilist_id: id,
            themoviedb_id: { tv: m.tmdbId },
            season: { tmdb: m.season },
            episode_offset: { tmdb: m.offset },
          })),
        ),
      );
    if (new URL(url).hostname === "graphql.anilist.co") return Promise.resolve(Response.json(fall));
    const path = new URL(url).pathname;
    const id = Number(path.split("/")[3]);
    if (path.endsWith("season/1"))
      return Promise.resolve(
        Response.json({
          season_number: 1,
          episodes: Array.from({ length: 6 }, (_, i) => ({
            ...season.episodes[0],
            id: id * 100 + i + 1,
            season_number: 1,
            episode_number: i + 1,
            air_date: "2020-01-01",
          })),
        }),
      );
    expect(path).toBe("/3/tv/" + String(id));
    return Promise.resolve(
      Response.json({
        ...show,
        id,
        status: "Ended",
        seasons: [{ season_number: 1, episode_count: 6 }],
      }),
    );
  });
});
afterEach(() => {
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
});
afterAll(() => {
  getDatabase().$client.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it("uses one TV target in ordinary picks and upcoming, and excludes a dismissed alias", async () => {
  const current = [anime(1), anime(2)];
  const edition = (hidden: number[]) =>
    makeEdition(current, [anime(2), anime(4)], [], [], mapping, [], {}, new Set(hidden));
  const published = await edition([]);
  expect(published.picks.map((c) => c.id)).toEqual([1]);
  expect(published.upcoming.map((c) => c.id)).toEqual([4]);
  expect((await edition([1])).picks).toEqual([]);
});
it("reserves sequels across aliases without collapsing distinct parts", async () => {
  const parent = await addShow(40);
  const result = await makeEdition(
    [anime(1), anime(2), anime(3)],
    [anime(1)],
    [{ ...anime(4), sequelIds: [2, 3] }],
    [],
    mapping,
    [parent],
    {},
    new Set(),
  );
  expect(result.sequels.map((s) => s.card.id)).toEqual([2, 3]);
  expect(result.picks).toEqual([]);
  expect(result.upcoming).toEqual([]);
});
const add = () => addDiscoverPick(tv, 1);
const feedback = () => saveProfile([], Date.now()).events["discover/add/10"];
it("credits the selected release once even after a different part is published", async () => {
  rememberCard(1, tv, { chosen: 1 });
  rememberCard(3, tv, { other: 1 });
  await expect(add()).resolves.toMatchObject({ inserted: true });
  const learned = feedback();
  expect(learned?.features).toEqual({ chosen: 1 });
  await expect(add()).resolves.toMatchObject({ inserted: false });
  expect(feedback()).toEqual(learned);
});
it("does not learn from a stale Add after Search wins", async () => {
  rememberCard(1, tv, { chosen: 1 });
  await addShow(tv);
  await expect(add()).resolves.toMatchObject({ inserted: false });
  expect(feedback()).toBeUndefined();
});
it("allows only one winner when Search and Discover overlap", async () => {
  rememberCard(1, tv, { chosen: 1 });
  await Promise.all([addShow(tv), add()]);
  expect(getShow(tv)).not.toBeNull();
  expect(feedback()).toBeUndefined();
});
it.each(["missing", "dismissed", "remapped", "parent dropped"])(
  "rolls back an ineligible Add when %s",
  async (reason) => {
    if (reason !== "missing")
      rememberCard(
        1,
        reason === "remapped" ? 40 : tv,
        { chosen: 1 },
        reason === "parent dropped" ? 40 : undefined,
      );
    if (reason === "dismissed") await dismissPick(1, tv);
    if (reason === "parent dropped") {
      await addShow(40);
      setManualStatus(40, "dropped");
    }
    await expect(add()).rejects.toThrow(/reload/i);
    expect(getShow(tv)).toBeNull();
    expect(feedback()).toBeUndefined();
  },
);
it("rolls back the new title and its episodes on a failed feedback write", async () => {
  rememberCard(1, tv, { chosen: 1 });
  const db = getDatabase().$client;
  db.exec(
    "CREATE TRIGGER reject_feedback BEFORE INSERT ON kv WHEN new.key='discover/add/10' BEGIN SELECT RAISE(ABORT,'write failed'); END",
  );
  try {
    await expect(add()).rejects.toThrow(/write failed/);
    expect(getShow(tv)).toBeNull();
    expect(feedback()).toBeUndefined();
  } finally {
    db.exec("DROP TRIGGER reject_feedback");
  }
});

const taste = () => observations(listLibrary(), [], mapping, watchProvenance());
it("requires four distinct individual watches and removes the boost on Undo", async () => {
  await addShow(tv);
  markUpTo(tv, 1, 4);
  expect(taste().events).toEqual([]);
  setSeasonWatched(tv, 1, false);
  for (let id = 1001; id <= 1003; id++) setEpisodeWatched(id, true);
  const token = markUpTo(tv, 1, 4);
  if (!token) throw Error("Missing receipt");
  expect(taste().events[0]?.weight).toBe(1);
  undoWatchChange(token);
  const fourth = setEpisodeWatched(1004, true);
  if (!fourth) throw Error("Missing receipt");
  expect(taste().events[0]?.weight).toBe(2);
  undoWatchChange(fourth);
  expect(taste().events[0]?.weight).toBe(1);
});
it("keeps imported completions and drops as undated context and replaces manual drops on correction", async () => {
  await addShow(tv);
  setSeasonWatched(tv, 1, true);
  getDatabase().update(watchStates).set({ source: "import" }).run();
  const completed = taste();
  expect(completed.events).toEqual([]);
  expect(completed.context["Genre: Mystery"]).toBeGreaterThan(0);
  getDatabase().update(shows).set({ manualStatus: "dropped" }).run();
  getDatabase().insert(kv).values({ key: "history.dropped.10", value: "1" }).run();
  expect(taste().events).toEqual([]);
  expect(taste().context["Genre: Mystery"]).toBeLessThan(0);
  setManualStatus(tv, "dropped");
  expect(taste().events[0]?.weight).toBe(-1);
  setManualStatus(tv, null);
  expect(taste()).toEqual(completed);
});

it("recognizes a manual finish after a transfer but never promotes a bulk finish", async () => {
  await addShow(tv);
  markUpTo(tv, 1, 5);
  getDatabase().update(watchStates).set({ source: "crunchyroll" }).run();
  const token = setEpisodeWatched(1006, true);
  if (!token) throw Error("Missing receipt");
  expect(taste().events[0]?.weight).toBe(4);
  undoWatchChange(token);
  expect(taste().events).toEqual([]);
  setEpisodeWatched(1001, false);
  setEpisodeWatched(1001, true);
  setSeasonWatched(tv, 1, true);
  expect(taste().events[0]?.weight).toBe(1);
});

it("omits a watched sequel even when it has a second catalog listing", async () => {
  const parent = await addShow(40);
  const known = await addShow(tv);
  const result = await makeEdition(
    [anime(2)],
    [],
    [{ ...anime(4), sequelIds: [2] }, anime(1)],
    [],
    mapping,
    [parent, known],
    {},
    new Set(),
  );
  expect(result.sequels).toEqual([]);
});

it("reverses a manual drop without treating a status correction as a fresh watch", async () => {
  await addShow(tv);
  setEpisodeWatched(1001, true);
  const initial = taste();
  setManualStatus(tv, "dropped");
  expect(taste().events[0]?.weight).toBe(-3);
  setManualStatus(tv, null);
  expect(taste()).toEqual(initial);
});

it("expires a release omitted by the latest edition before allowing Add", async () => {
  rememberCard(1, tv, { chosen: 1 });
  expect((await getDiscover()).picks).toEqual([]);
  await expect(add()).rejects.toThrow(/reload/i);
  expect(getShow(tv)).toBeNull();
  expect(feedback()).toBeUndefined();
});

it.each(["Search", "Discover"])(
  "excludes removed and re-added memberships after a %s Add",
  async (source) => {
    const day = 86400000,
      start = Date.UTC(2026, 0, 1);
    const db = getDatabase();
    const reader = new DatabaseSync(join(dir, "tracktv.sqlite"), { readOnly: true });
    const report = () => outcomes(reader, start + 31 * day).total;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(start);
      changeResearch({
        action: "start",
        revision: researchStatus(db).revision,
        archive: false,
        interactions: false,
        days: 90,
      });
      const issue = registerIssue(db, [{ id: 1, tmdbId: tv }], "local");
      if (!issue) throw Error("No issue");
      recordView(db, { issue, id: 1, position: 1, lead: true, kind: "action" });
      vi.setSystemTime(start + day);
      rememberCard(1, tv, { chosen: 1 });
      if (source === "Search") await addShow(tv);
      else await add();
      vi.setSystemTime(start + 2 * day);
      setEpisodeWatched(1001, true);
      expect(report()).toMatchObject({ feedback: { adds14: 1 }, starts14: { hits: 1 } });
      vi.setSystemTime(start + 3 * day);
      removeShow(tv);
      expect(report()).toMatchObject({ feedback: { adds14: 1 }, starts14: { excluded: 1 } });
      vi.setSystemTime(start + 4 * day);
      await addShow(tv);
      setEpisodeWatched(1001, true);
      expect(report()).toMatchObject({ feedback: { adds14: 1 }, starts14: { excluded: 1 } });
    } finally {
      reader.close();
      vi.useRealTimers();
    }
  },
);

it("never shares a dismissal between a disputed release and another part of the same series", () => {
  const link = { anilist_id: 1, mal_id: 101, themoviedb_id: { tv }, season: { tmdb: 1 } };
  const other = { anilist_id: 2, mal_id: 102, themoviedb_id: { tv } };
  for (const releases of [
    [link, { ...link, season: { tmdb: 2 } }],
    [{ ...link, season: { tmdb: 2 } }, link],
  ]) {
    const map = buildIdMap([...releases, other]);
    expect(hiddenPicks(map, new Set([1]))).toEqual(new Set([1]));
    expect(hiddenPicks(map, new Set([2]))).toEqual(new Set([2]));
  }
});

it("keeps archive and seasonal actions independent when publishing the other selection", async ({
  onTestFinished,
}) => {
  // Check the full dismissal weight before the profile starts decaying.
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  rememberCard(1, tv, {});
  rememberArchive([{ id: 4, tmdbId: 40, features: { "Genre: Adventure": 1 } }]);
  await dismissPick(1, tv);
  expireCards();
  await dismissPick(4, 40);
  await dismissPick(4, 40);
  const profile = saveProfile([], Date.now());
  expect(profile.weights["Genre: Adventure"]).toBe(-2);
  rememberArchive([{ id: 2, tmdbId: tv, features: {} }]);
  rememberArchive([]);
  await expect(dismissPick(2, tv)).rejects.toThrow(/reload/i);
});
