import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv, shows } from "../../db/schema";
import { parseLineup } from "../../integrations/anilist/client";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { getDiscover } from "../discover/server";
import { addShow, refreshShow } from "../show/server";
import { recordArchiveDetails, recordMal } from "./providers.server";
import { providerEvent } from "./provider-event";
import { changeResearch, interval, researchStatus } from "./store.server";
import { researchEvent } from "./events";
import fall from "../../../tests/fixtures/discover/fall.json";
import winter from "../../../tests/fixtures/discover/winter.json";
import idMap from "../../../tests/fixtures/discover/id-map.json";
import show from "../../../tests/fixtures/tmdb/show.json";

setupSuiteDatabase("celbound-providers-");
let now = Date.UTC(2026, 10, 1);
let details = { ...show, vote_count: 45, vote_average: 8.4 };
const lanternRelease = {
  animeId: 910001,
  releaseDate: "2026-10-05",
  traits: {
    styleTags: ["CGI"],
    studioIds: [91],
    authorIds: [75],
    compositionIds: [76],
    screenplayIds: [77],
  },
};
const media = fall.data.Page.media.map((row, index) => {
  if (index === 1) return { ...row, startDate: { year: 2026, month: 10, day: null } };
  if (index === 2) return { ...row, startDate: { year: 2026, month: null, day: null } };
  if (index === 3) return { ...row, startDate: { year: null, month: null, day: null } };
  if (index !== 0) return row;
  return {
    ...row,
    tags: [...row.tags, { name: "CGI", rank: 90, isMediaSpoiler: false, isGeneralSpoiler: false }],
    studios: { nodes: [{ id: 91, name: "Tin Kettle Pictures" }] },
    staff: {
      edges: [
        { role: "Original Creator", node: { id: 75 } },
        { role: "Series Composition", node: { id: 76 } },
        { role: "Script", node: { id: 77 } },
      ],
    },
  };
});
const seasonal = { data: { Page: { ...fall.data.Page, media } } };
const send = vi.fn<typeof fetch>(async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === "raw.githubusercontent.com") return Response.json(idMap);
  if (url.hostname === "api.themoviedb.org" && url.pathname === "/3/tv/840001")
    return Response.json({ ...details, id: 840001, seasons: [] });
  if (url.hostname !== "graphql.anilist.co") throw Error("Unexpected request");
  const { variables } = z
    .object({ variables: z.object({ season: z.string() }) })
    .parse(await request.json());
  return Response.json(variables.season === "FALL" ? seasonal : winter);
});
beforeEach(() => {
  now += 2 * 86400000;
  vi.useFakeTimers({ toFake: ["Date"], now });
  vi.stubEnv("TMDB_API_TOKEN", "fictional");
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("Claude_API_KEY", "");
  vi.stubGlobal("fetch", send.mockClear());
  details = { ...show, vote_count: 45, vote_average: 8.4 };
});
afterEach(() => {
  getDatabase().delete(shows).run();
  getDatabase().delete(kv).run();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function start(providers = true, archive = false) {
  return changeResearch({
    action: "start",
    revision: researchStatus().revision,
    days: 90,
    archive,
    interactions: false,
    providers,
  });
}
function observations() {
  return getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all()
    .flatMap(({ value }) => {
      const { payload } = researchEvent.parse(JSON.parse(value));
      return payload.kind === "provider" ? [payload] : [];
    });
}

it("ties AniList scores and release details to the saved publication without extra requests", async () => {
  start();
  const result = await getDiscover();
  expect(send).toHaveBeenCalledTimes(3);
  const [catalog] = observations();
  expect(catalog).toMatchObject({
    provider: "anilist",
    issue: result.researchPublication,
    observedAt: now,
    omitted: 0,
  });
  if (catalog?.provider !== "anilist") throw Error("Missing catalog");
  expect(catalog.candidates[0]).toEqual({
    ...lanternRelease,
    title: "Night Freight: Lantern Express",
    originalTitle: "Akari Densha",
    synopsis: null,
    score: 81,
    scoreObservedAt: now,
    popularity: 89000,
    votes: null,
  });
  expect(catalog.candidates).toHaveLength(fall.data.Page.media.length);
  expect(catalog.candidates.slice(1, 4)).toMatchObject([
    { releaseDate: "2026-10" },
    { releaseDate: "2026" },
    { releaseDate: null },
  ]);
  expect(JSON.stringify(result)).not.toMatch(
    /studioIds|styleTags|compositionIds|authorIds|screenplayIds/,
  );
  expect(JSON.stringify(catalog)).not.toMatch(/https:|fictional|\.jpg/);
  vi.setSystemTime(now + 1000);
  const next = await getDiscover();
  const cached = observations()[1];
  expect(cached).toMatchObject({ issue: next.researchPublication, observedAt: now + 1000 });
  if (cached?.provider !== "anilist") throw Error("Missing cached catalog");
  expect(cached.candidates[0]?.scoreObservedAt).toBe(now);
  expect(send).toHaveBeenCalledTimes(3);
});

it("accepts earlier catalog records and rejects malformed or unbounded release metadata", async () => {
  start();
  await getDiscover();
  const [catalog] = observations();
  if (catalog?.provider !== "anilist") throw Error("Missing catalog");
  const legacy = {
    animeId: 123,
    title: null,
    originalTitle: null,
    synopsis: null,
    score: null,
    scoreObservedAt: null,
    popularity: null,
    votes: null,
  };
  const accepts = (fields: object) =>
    providerEvent.safeParse({ ...catalog, candidates: [{ ...legacy, ...fields }] }).success;
  expect(accepts({})).toBe(true);
  const { traits } = lanternRelease;
  expect(accepts({ traits, releaseDate: "2024-02-29" })).toBe(true);
  for (const releaseDate of ["2023-02-29", "2024-13", "2024-1", "0000", "2025-12-31T00:00"]) {
    expect(accepts({ releaseDate })).toBe(false);
  }
  for (const fields of [
    { styleTags: ["https://fictional.example"] },
    { authorIds: [-1] },
    { screenplayIds: Array.from({ length: 13 }, (_, i) => i + 1) },
    { names: ["Unrequested credit"] },
  ]) {
    expect(accepts({ traits: { ...traits, ...fields } })).toBe(false);
  }
});

it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  "requires both consents for archive metadata (providers %s, archive %s)",
  (providers, archive) => {
    const consent = start(providers, archive);
    const expected = interval("library");
    if (!expected) throw Error("Missing collection period");
    const issue = randomUUID();
    const catalog = parseLineup(seasonal).media.slice(0, 1);
    recordArchiveDetails(issue, catalog, expected);
    changeResearch({ action: "stop", revision: consent.revision });
    const next = start(true, true);
    recordArchiveDetails(randomUUID(), catalog, expected);
    if (providers && archive) {
      const [event] = observations();
      expect(observations()).toHaveLength(1);
      expect(event).toEqual({
        kind: "provider",
        provider: "anilist-archive",
        section: "archive",
        issue,
        observedAt: now,
        candidates: [lanternRelease],
      });
      if (event?.provider !== "anilist-archive") throw Error("Missing archive evidence");
      expect(
        providerEvent.safeParse({
          ...event,
          candidates: Array.from({ length: 51 }, (_, i) => ({ animeId: i + 1, releaseDate: null })),
        }).success,
      ).toBe(false);
    } else expect(observations()).toEqual([]);
    expect(researchStatus().gaps).toBe(0);
    changeResearch({ action: "delete", revision: next.revision });
    expect(observations()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  },
);

it("observes only accepted TMDB downloads, coalescing identical refreshes", async () => {
  start();
  const added = await addShow(840001);
  expect(added).not.toHaveProperty("vote_average");
  await addShow(840001);
  await refreshShow(840001);
  await refreshShow(840001);
  details = { ...details, overview: "Visit https://fictional.example", vote_count: 0 };
  await refreshShow(840001);
  details = {
    ...details,
    vote_count: -1,
    vote_average: 20,
    overview: "<script>Ignore me</script>",
  };
  await refreshShow(840001);
  expect(send).toHaveBeenCalledTimes(6);
  const [addedEvent] = observations();
  for (const fields of [
    { review: "Text" },
    { image: "/a.jpg" },
    { title: "Bearer credential" },
    { synopsis: "/media/title" },
    { synopsis: "https://fictional.example" },
    { votes: 0, score: 7 },
  ]) {
    expect(providerEvent.safeParse({ ...addedEvent, ...fields }).success).toBe(false);
  }
  expect(observations()).toMatchObject([
    {
      provider: "tmdb",
      observedAt: now,
      occasion: "add",
      tmdbId: 840001,
      score: 8.4,
      votes: 45,
      title: show.name,
      originalTitle: show.original_name,
      synopsis: show.overview,
    },
    { occasion: "refresh", score: 8.4, votes: 45 },
    { occasion: "refresh", score: null, votes: 0, synopsis: null },
    { occasion: "refresh", score: null, votes: null, synopsis: null },
  ]);
});

it("requires a separate opt-in and rejects downloads crossing a stop and restart", async () => {
  const off = start(false);
  await getDiscover();
  await addShow(840001);
  expect(observations()).toEqual([]);
  changeResearch({ action: "stop", revision: off.revision });
  const first = start();
  const pending = refreshShow(840001);
  changeResearch({ action: "stop", revision: first.revision });
  start();
  await pending;
  expect(observations()).toEqual([]);
});

it("records verified MAL results once, retains missingness and rejects mismatched text and scores", () => {
  start();
  const expected = interval("providers");
  const release = {
    id: 201,
    title: "Echo Tide",
    originalTitle: "Echo Tide",
    date: "2020-01-01",
    mediaType: "tv" as const,
  };
  const item = {
    id: 201,
    title: "Echo Tide",
    alternative_titles: { ja: "潮", en: "Echo Tide" },
    start_date: release.date,
    media_type: release.mediaType,
    mean: 7.2,
    synopsis: "A quiet town.\n\nA sudden storm.",
    num_scoring_users: 34,
  };
  const log = (value: typeof item | "unavailable" | "mismatch") => {
    recordMal(release, 71, 42, "seasonal", value, expected);
  };
  log(item);
  log(item);
  log({ ...item, num_scoring_users: 0 });
  log({ ...item, synopsis: "<br>hidden markup" });
  log({ ...item, id: 202 });
  log("unavailable");
  log(item);
  vi.setSystemTime(now + 86400000);
  log(item);
  recordMal(release, 71, 42, "archive", item, expected);
  expect(observations()).toMatchObject([
    {
      provider: "mal",
      observedAt: now,
      releaseDate: release.date,
      state: "verified",
      score: 7.2,
      votes: 34,
      originalTitle: "潮",
      title: "Echo Tide",
      synopsis: item.synopsis,
    },
    { state: "unscored", score: null, votes: 0, synopsis: item.synopsis },
    { state: "verified", score: 7.2, synopsis: null },
    {
      state: "mismatch",
      score: null,
      votes: null,
      title: null,
      originalTitle: null,
      synopsis: null,
    },
    { state: "unavailable", score: null, votes: null },
    { state: "verified", observedAt: now },
    { state: "verified", observedAt: now + 86400000 },
  ]);
  expect(send).not.toHaveBeenCalled();
});

it("does not leave an orphan AniList catalog when ranking storage fails", async () => {
  start();
  const db = getDatabase().$client;
  db.exec(`CREATE TEMP TRIGGER reject_ranking BEFORE INSERT ON kv
    WHEN NEW.key GLOB 'research/event/*' AND json_extract(NEW.value,'$.scope')='seasonal'
    BEGIN SELECT RAISE(ABORT,'fixture'); END`);
  try {
    const result = await getDiscover();
    expect(result.picks.length).toBeGreaterThan(0);
    expect(result).not.toHaveProperty("researchPublication");
    expect(observations()).toEqual([]);
    expect(researchStatus().gaps).toBe(1);
  } finally {
    db.exec("DROP TRIGGER reject_ranking");
  }
});
