import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { getDatabase } from "../../db/client";
import { kv } from "../../db/schema";
import { rankingQuality } from "../../domain/recommend/quality";
import { setupSuiteDatabase } from "../../tests/suite-database";
import { releaseRating } from "../preview/release";
import { researchEvent } from "../research/events";
import { changeResearch, researchStatus } from "../research/store.server";
import { cooldownMs } from "./cooldown";
import { getArchive } from "./archive-server";
import { dismissPick, getDiscover } from "./server";
import { comparisonBallots } from "./evaluation/inputs";
import { freeze } from "./evaluation/snapshot";
import fall from "../../../tests/fixtures/discover/fall.json";

setupSuiteDatabase("audience-draw-");
let now = Date.UTC(2026, 10, 1);
const model = vi.fn<typeof fetch>();
const rating = vi.fn<typeof fetch>();

function release(id: number, averageScore: number) {
  const title = "Lantern " + String.fromCharCode(64 + id);
  return {
    ...fall.data.Page.media[0],
    id,
    idMal: id + 10,
    format: "TV",
    status: "FINISHED",
    title: { english: title, romaji: title },
    startDate: { year: id > 4 ? 2025 : 2026, month: 10, day: 2 },
    genres: [title],
    tags: [],
    studios: { nodes: [] },
    relations: { edges: [] },
    averageScore,
  };
}

beforeEach(() => {
  now += 3 * 86400000;
  vi.useFakeTimers({ toFake: ["Date"], now });
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("Claude_API_KEY", "");
  vi.stubEnv("MAL_CLIENT_ID", "fixture-only");
  const current = [release(1, 80), release(2, 82), release(3, 83), release(4, 84)];
  const archive = [release(5, 80), release(6, 82)];
  const mapping = [...current, ...archive].map(({ id, idMal }) => ({
    anilist_id: id,
    mal_id: idMal,
    themoviedb_id: { tv: id + 20 },
    season: { tmdb: 1 },
  }));
  const send: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    if (request.url.includes("raw.githubusercontent.com"))
      return Promise.resolve(Response.json(mapping));
    if (request.url.includes("myanimelist.net")) return rating(input, init);
    if (request.url.includes("anthropic.com")) return model(input, init);
    if (!request.url.includes("anilist.co")) throw Error("Unexpected request");
    const body = z.string().parse(init?.body);
    const media = body.includes('"ids"') ? archive : body.includes('"FALL"') ? current : [];
    return Promise.resolve(
      Response.json({ data: { Page: { media, pageInfo: { hasNextPage: false } } } }),
    );
  };
  vi.stubGlobal("fetch", send);
});

afterEach(() => {
  getDatabase().delete(kv).run();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  model.mockReset();
  rating.mockReset();
});

function result(id: number, mean: number) {
  const { idMal, title, startDate } = release(id, 80);
  return Response.json({
    id: idMal,
    title: title.english,
    start_date: String(startDate.year) + "-10-02",
    media_type: "tv",
    mean,
    num_scoring_users: 100000,
  });
}

it("uses a previous archive impression locally without starting new requests", async () => {
  const cards = await getArchive();
  expect(cards.map((c) => c.id)).toEqual([6, 5]);
  const [, card] = cards;
  if (!card?.ratingKey) throw Error("No archive rating");
  rating.mockResolvedValueOnce(result(5, 9));
  await releaseRating(card.id, card.tmdbId, card.ratingKey);
  expect((await getArchive()).map((c) => c.id)).toEqual([5, 6]);
  expect(rating).toHaveBeenCalledOnce();
  expect(model).not.toHaveBeenCalled();
});

it("freezes the verified ballot before ranking, preserving the original score and cooldown", async () => {
  const first = await getDiscover();
  const card = first.picks.find((c) => c.id === 1);
  if (!card?.ratingKey) throw Error("No seasonal rating");
  await dismissPick(2, 22);
  changeResearch({
    action: "start",
    revision: researchStatus().revision,
    days: 90,
    providers: true,
    archive: false,
    interactions: false,
  });
  const { id, tmdbId, ratingKey } = card;
  const lookup = () => releaseRating(id, tmdbId, ratingKey);
  rating.mockResolvedValueOnce(result(1, 9)).mockResolvedValueOnce(result(1, 5));
  await lookup();
  vi.setSystemTime(now + 1);
  vi.stubEnv("Claude_API_KEY", "fixture-only");
  const ranked = () =>
    Response.json({
      stop_reason: "end_turn",
      content: [{ type: "text", text: '{"order":[1,2,3]}' }],
    });
  model.mockImplementationOnce(async () => {
    vi.setSystemTime(now + 2);
    await lookup();
    return ranked();
  });
  const drawn = await getDiscover();
  expect(drawn.ranking).toBe("claude");
  const prompt = (index: number) =>
    z
      .object({ messages: z.tuple([z.object({ content: z.string() })]) })
      .parse(JSON.parse(z.string().parse(model.mock.calls[index]?.[1]?.body))).messages[0].content;
  const input = prompt(0);
  expect(input).toContain(JSON.stringify(rankingQuality(9, 100000)));
  expect(input).not.toMatch(/rankingMal|votes|myanimelist|malId|animeId|tmdbId/i);
  const rows = getDatabase()
    .select()
    .from(kv)
    .all()
    .filter((r) => r.key.startsWith("research/event/"))
    .map((r) => researchEvent.parse(JSON.parse(r.value)).payload);
  const replay = rows.find((row) => row.kind === "replay");
  if (!replay) throw Error("Missing replay");
  expect(rows.find((row) => row.kind === "ranking")).toMatchObject({ policy: 3 });
  expect(replay.snapshot.qualityPolicy).toBe("mal-first-v1");
  expect(replay.snapshot.candidates.find((c) => c.id === 1)).toMatchObject({
    quality: 80,
    mal: { mean: 9, votes: 100000, at: now },
  });
  const [ballot] = await comparisonBallots(freeze([replay.snapshot]));
  expect(JSON.stringify(ballot?.input)).toBe(input);
  await getDiscover();
  expect(rating).toHaveBeenCalledTimes(2);
  expect(model).toHaveBeenCalledOnce();
  vi.setSystemTime(now + cooldownMs + 10);
  model.mockResolvedValueOnce(ranked());
  await getDiscover();
  expect(prompt(1)).toContain(JSON.stringify(rankingQuality(5, 100000)));
  vi.setSystemTime(now + 2 * cooldownMs + 10);
  await getDiscover();
  expect(model).toHaveBeenCalledTimes(2);
  expect(rating).toHaveBeenCalledTimes(2);
});
