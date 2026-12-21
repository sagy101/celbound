import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { deferred } from "../../tests/deferred";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { changeResearch, interval, researchStatus } from "../research/store.server";
import { researchEvent } from "../research/events";
import { archiveSelection } from "../discover/archive-selection";
import { seasonalLineup } from "../../integrations/anilist/client";
import { loadIdMap } from "../../integrations/idmap/client";
import { makeEdition } from "../discover/edition";
import { rankingSignals, releaseMatch, releaseRating } from "./release";
import fall from "../../../tests/fixtures/discover/fall.json";

setupSuiteDatabase("edition-rating-");

const catalog = {
  ...fall.data.Page.media[0],
  id: 100,
  idMal: 50,
  format: "TV",
  title: { english: "Rainfall", romaji: "Ame" },
  startDate: { year: 2026, month: 10, day: 2 },
};
const synopsis = "A quiet town.\n\nA sudden storm.";
const record = {
  id: 50,
  title: "Ame",
  start_date: "2026-10-02",
  media_type: "tv",
  mean: 9,
  num_scoring_users: 520,
};
const page = (idMal: number) =>
  Response.json({
    data: { Page: { media: [{ ...catalog, idMal }], pageInfo: { hasNextPage: false } } },
  });
const mal = vi.fn<typeof fetch>();
function requestedFields() {
  const call = mal.mock.calls[0];
  if (!call) throw Error("Missing MAL request");
  const query = new URL(new Request(...call).url).searchParams;
  return query.get("fields")?.split(",");
}
const day = 86400000;
let start = Date.UTC(2026, 9, 1);
let offset: number;
beforeEach(() => {
  // Keep each case outside earlier catalog caches.
  start += 3 * day;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  offset = 0;
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("MAL_CLIENT_ID", "fictional");
  vi.stubEnv("Claude_API_KEY", "");
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url.includes("raw.githubusercontent.com"))
      return Promise.resolve(
        Response.json([
          {
            anilist_id: 100,
            mal_id: 50,
            themoviedb_id: { tv: 101 },
            season: { tmdb: 1 },
            episode_offset: { tmdb: offset },
          },
        ]),
      );
    if (url.includes("anilist.co"))
      return Promise.resolve(
        page(typeof init?.body === "string" && init.body.includes("WINTER") ? 51 : 50),
      );
    return mal(url, init);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  getDatabase().delete(kv).run();
  mal.mockReset();
  vi.useRealTimers();
});

async function issue(archive = false) {
  const media = await seasonalLineup({ year: 2026, name: "FALL" });
  const mapping = await loadIdMap();
  const [card] = archive
    ? archiveSelection(media, mapping, new Map(), {})
    : (await makeEdition(media, [], [], [], mapping, [], {}, new Set())).picks;
  if (!card?.ratingKey) throw Error("Expected a published card");
  return { id: card.id, tmdbId: card.tmdbId, ratingKey: card.ratingKey };
}

it("rejects a superseded key before lookup and a conflicting release during lookup", async () => {
  const card = await issue();
  expect(await releaseRating(card.id, card.tmdbId, "0".repeat(64))).toBeNull();
  expect(mal).not.toHaveBeenCalled();

  mal.mockImplementationOnce(async () => {
    await seasonalLineup({ year: 2027, name: "WINTER" });
    return Response.json(record);
  });
  expect(await releaseRating(card.id, card.tmdbId, card.ratingKey)).toBeNull();
  expect(mal).toHaveBeenCalledOnce();
});

it.each([0, 12])(
  "checks the fresh TV offset %i when a crosswalk changes during lookup",
  async (nextOffset) => {
    enable();
    await loadIdMap();
    vi.setSystemTime(start + day - 200);
    const card = await issue();
    mal.mockImplementationOnce(async () => {
      vi.setSystemTime(start + day + 1);
      offset = nextOffset;
      await loadIdMap();
      return Response.json(record);
    });
    const rating = await releaseRating(card.id, card.tmdbId, card.ratingKey);
    if (nextOffset === 0) expect(rating).toEqual({ id: 50, mean: 9, votes: 520 });
    else expect(rating).toBeNull();
    expect(observations()).toHaveLength(nextOffset === 0 ? 1 : 0);
    expect(mal).toHaveBeenCalledOnce();
  },
);

function enable(providers = true, archive = false) {
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    providers,
    archive,
    interactions: false,
    days: 90,
  });
}
function observations() {
  return getDatabase()
    .$client.prepare<[], { value: string }>(
      "SELECT value FROM kv WHERE key GLOB 'research/event/*' ORDER BY rowid",
    )
    .all()
    .map(({ value }) => researchEvent.parse(JSON.parse(value)))
    .filter((event) => event.payload.kind === "provider");
}

it.each([
  [false, false, false, false],
  [true, false, false, true],
  [true, false, true, false],
  [true, true, true, true],
] as const)(
  "captures verified provider results only for the originating scope (providers %s, archive %s, from archive %s)",
  async (providers, archive, fromArchive, save) => {
    const card = await issue(fromArchive);
    enable(providers, archive);
    mal.mockImplementationOnce(() => {
      vi.setSystemTime(start + 300);
      return Promise.resolve(
        Response.json({
          ...record,
          alternative_titles: { en: "Rainfall", ja: "雨" },
          synopsis,
        }),
      );
    });
    expect(await releaseRating(card.id, card.tmdbId, card.ratingKey)).toEqual({
      id: 50,
      mean: 9,
      votes: 520,
    });
    expect(mal).toHaveBeenCalledOnce();
    expect(requestedFields()?.includes("synopsis")).toBe(save);
    const events = observations();
    expect(events).toHaveLength(save ? 1 : 0);
    if (save)
      expect(events[0]).toMatchObject({
        scope: "providers",
        payload: {
          provider: "mal",
          observedAt: start + 300,
          animeId: 100,
          tmdbId: 101,
          malId: 50,
          releaseDate: "2026-10-02",
          section: fromArchive ? "archive" : "seasonal",
          state: "verified",
          score: 9,
          votes: 520,
          title: "Ame",
          englishTitle: "Rainfall",
          originalTitle: "雨",
          synopsis,
        },
      });
  },
);

it.each([
  ["mismatch", { ...record, title: "Unrelated sequel" }, null],
  ["mismatch", { ...record, id: 51 }, null],
  ["unscored", { ...record, mean: null, num_scoring_users: 0 }, 0],
  ["unscored", { ...record, mean: null }, 520],
  ["unscored", { ...record, num_scoring_users: null }, null],
  ["unavailable", null, null],
] as const)(
  "reports %s without crediting a score to this release %#",
  async (state, item, votes) => {
    enable();
    const card = await issue();
    mal.mockResolvedValueOnce(
      item ? Response.json({ ...item, synopsis }) : new Response(null, { status: 503 }),
    );
    expect(await releaseRating(card.id, card.tmdbId, card.ratingKey)).toBeNull();
    expect(mal).toHaveBeenCalledOnce();
    expect(observations()).toMatchObject([
      {
        payload: {
          provider: "mal",
          state,
          score: null,
          votes,
          malId: 50,
          title: state === "unscored" ? "Ame" : null,
          synopsis: state === "unscored" ? synopsis : null,
        },
      },
    ]);
  },
);

it("serves a pre-upgrade card without assuming archive consent", async () => {
  const [anime] = await seasonalLineup({ year: 2026, name: "FALL" });
  if (!anime) throw Error("Missing fixture");
  const match = releaseMatch(anime, (await loadIdMap()).get(anime.id));
  if (match.kind !== "candidate") throw Error("Missing release");
  enable();
  mal.mockResolvedValueOnce(Response.json(record));
  expect(await releaseRating(anime.id, 101, match.key)).toEqual({ id: 50, mean: 9, votes: 520 });
  expect(requestedFields()).not.toContain("synopsis");
  expect(observations()).toEqual([]);
});

it.each([false, true])(
  "does not adopt a shared lookup after consent changes (started enrolled %s)",
  async (active) => {
    if (active) enable();
    const card = await issue();
    const lookup = () => releaseRating(card.id, card.tmdbId, card.ratingKey);
    const inflight = deferred<Response>();
    const started = deferred<undefined>();
    mal.mockImplementationOnce(() => {
      started.resolve(undefined);
      return inflight.promise;
    });
    const first = lookup();
    await started.promise;
    if (active) changeResearch({ action: "stop", revision: researchStatus().revision });
    enable();
    const second = lookup();
    await loadIdMap();
    inflight.resolve(Response.json({ ...record, synopsis }));
    const rating = { id: 50, mean: 9, votes: 520 };
    expect(await Promise.all([first, second])).toEqual([rating, rating]);
    expect(mal).toHaveBeenCalledOnce();
    expect(requestedFields()?.includes("synopsis")).toBe(active);
    const [anime] = await seasonalLineup({ year: 2026, name: "FALL" });
    if (!anime) throw Error("Missing release");
    expect(
      rankingSignals(anime, (await loadIdMap()).get(anime.id), "seasonal", {
        at: Date.now(),
        providers: interval("providers"),
      }),
    ).toBeUndefined();
    expect(observations()).toEqual([]);
    mal.mockResolvedValueOnce(Response.json({ ...record, synopsis }));
    expect(await lookup()).toEqual(rating);
    expect(observations()).toHaveLength(1);
  },
);

it.each([undefined, null, 21, "<b>A title</b>", "See https://example.invalid", "x".repeat(4097)])(
  "keeps the verified rating when the optional synopsis is missing or unsupported %#",
  async (text) => {
    enable();
    const card = await issue();
    mal.mockResolvedValueOnce(Response.json({ ...record, synopsis: text }));
    expect(await releaseRating(card.id, card.tmdbId, card.ratingKey)).toEqual({
      id: 50,
      mean: 9,
      votes: 520,
    });
    expect(observations()).toMatchObject([{ payload: { score: 9, votes: 520, synopsis: null } }]);
  },
);

it("does not request a synopsis when consent changes while checking the release", async () => {
  enable();
  const card = await issue();
  mal.mockResolvedValueOnce(Response.json(record));
  const pending = releaseRating(card.id, card.tmdbId, card.ratingKey);
  changeResearch({ action: "stop", revision: researchStatus().revision });
  enable();
  expect(await pending).toEqual({ id: 50, mean: 9, votes: 520 });
  expect(requestedFields()).not.toContain("synopsis");
  expect(observations()).toEqual([]);
});

it("keeps the saved synopsis out of the next ranking request and published cards", async () => {
  enable();
  const card = await issue();
  mal.mockResolvedValueOnce(Response.json({ ...record, synopsis }));
  await releaseRating(card.id, card.tmdbId, card.ratingKey);
  expect(observations()).toMatchObject([{ payload: { synopsis } }]);
  const [anime] = await seasonalLineup({ year: 2026, name: "FALL" });
  if (!anime) throw Error("Missing release");
  const mapping = new Map(await loadIdMap());
  mapping.set(101, { tmdbId: 102, season: 1 });
  const model = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json({
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify({ order: [1, 2] }) }],
    }),
  );
  vi.stubEnv("Claude_API_KEY", "fictional");
  vi.stubGlobal("fetch", model);
  const edition = await makeEdition(
    [anime, { ...anime, id: 101, title: "Clouds" }],
    [],
    [],
    [],
    mapping,
    [],
    { "Genre: Mystery": 1 },
    new Set(),
  );
  expect(model).toHaveBeenCalledOnce();
  expect(model.mock.calls[0]?.[1]?.body).toContain("candidates");
  expect(JSON.stringify([model.mock.calls, edition])).not.toMatch(/synopsis|sudden storm/);
});

async function draw(archive = false, at = Date.now()) {
  const [anime] = await seasonalLineup({ year: 2026, name: "FALL" });
  if (!anime) throw Error("Missing release");
  const mapping = new Map(await loadIdMap());
  mapping.set(101, { tmdbId: 102, season: 1 });
  mapping.set(102, { tmdbId: 103, season: 1 });
  // Keep another neutral release within the wildcard window throughout.
  const candidates = [
    anime,
    { ...anime, id: 101, title: "Clouds", quality: 82 },
    { ...anime, id: 102, title: "Haze", features: {}, genres: [], quality: 86 },
  ];
  const weights = { "Genre: Mystery": 1 };
  const cutoff = { at, providers: interval("providers") };
  if (archive) return archiveSelection(candidates, mapping, new Map(), weights, cutoff);
  return (
    await makeEdition(
      candidates,
      [],
      [],
      [],
      mapping,
      [],
      weights,
      new Set(),
      undefined,
      undefined,
      undefined,
      undefined,
      cutoff,
    )
  ).picks;
}

it.each([false, true])(
  "only reuses verified ratings from the same section on later draws (archive %s)",
  async (archive) => {
    const card = await issue(archive);
    expect((await draw(archive))[0]?.id).toBe(101);
    mal.mockResolvedValueOnce(Response.json({ ...record, num_scoring_users: 100000 }));
    await releaseRating(card.id, card.tmdbId, card.ratingKey);
    expect((await draw(archive, start - 1))[0]?.id).toBe(101);
    expect((await draw(!archive))[0]?.id).toBe(101);
    const picks = await draw(archive);
    expect(picks[0]).toMatchObject({ id: 100, score: 81 });
    expect(JSON.stringify(picks)).not.toMatch(/rankingQuality|rankingMal|votes|90% on AniList/);
    expect(observations()).toHaveLength(0);
    vi.stubEnv("MAL_CLIENT_ID", "");
    expect((await draw(archive))[0]?.id).toBe(101);
    expect(mal).toHaveBeenCalledOnce();
  },
);

it.each(["expired", "unscored", "consent", "conflict", "unknown"] as const)(
  "discards %s rating evidence",
  async (why) => {
    const card = await issue();
    const lookup = () => releaseRating(card.id, card.tmdbId, card.ratingKey);
    mal.mockResolvedValueOnce(Response.json({ ...record, num_scoring_users: 100000 }));
    await lookup();
    expect((await draw())[0]?.id).toBe(100);
    if (why === "expired") vi.setSystemTime(start + day);
    if (why === "consent") enable();
    if (why === "conflict") await seasonalLineup({ year: 2027, name: "WINTER" });
    if (why === "unscored" || why === "unknown") {
      mal.mockResolvedValueOnce(
        why === "unscored"
          ? Response.json({ ...record, num_scoring_users: 0 })
          : new Response(null, { status: 503 }),
      );
      expect(await lookup()).toBeNull();
    }
    expect((await draw())[0]?.id).toBe(101);
    expect(mal).toHaveBeenCalledTimes(why === "unscored" || why === "unknown" ? 2 : 1);
  },
);

it("ignores a valid score if another tab corrected the release after the draw loaded", async () => {
  const mapping = await loadIdMap();
  vi.setSystemTime(start + day - 200);
  const card = await issue();
  const [anime] = await seasonalLineup({ year: 2026, name: "FALL" });
  if (!anime) throw Error("Missing release");
  mal.mockResolvedValueOnce(Response.json(record));
  await releaseRating(card.id, card.tmdbId, card.ratingKey);
  const signals = () =>
    rankingSignals(anime, mapping.get(card.id), "seasonal", {
      at: Date.now(),
      providers: null,
    });
  expect(signals()).toBeDefined();
  vi.setSystemTime(start + day + 1);
  offset = 12;
  await loadIdMap();
  expect(signals()).toBeUndefined();
});
