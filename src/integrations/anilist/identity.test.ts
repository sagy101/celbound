import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { animeByIds, cachedAnime, parseLineup, scoreObservedAt, seasonalLineup } from "./client";
import fall from "../../../tests/fixtures/discover/fall.json";

beforeEach(() => {
  vi.stubEnv("ANILIST_ENABLED", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const first = { ...fall.data.Page.media[0], id: 100, idMal: 50 };
function batch(media: (typeof first)[], hasNextPage = false) {
  return Response.json({ data: { Page: { media, pageInfo: { hasNextPage } } } });
}

it("withholds contradictory releases within and across seasonal pages while keeping lineup order", async () => {
  const other = { ...first, idMal: 51 };
  const same = { ...first, id: 101 };
  const split = { ...first, id: 102, format: "TV" };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(batch([other, first, same, split], true))
    .mockResolvedValueOnce(batch([same, { ...split, format: "ONA" }, { ...first, id: 103 }]));
  vi.stubGlobal("fetch", transport);
  const rows = await seasonalLineup({ name: "FALL", year: 2091 });
  expect(rows.map((row) => row.id)).toEqual([100, 101, 102, 103]);
  expect(cachedAnime(100)).toBeNull();
  expect(cachedAnime(102)).toBeNull();
  expect(cachedAnime(101)?.idMal).toBe(50);
  expect(transport).toHaveBeenCalledTimes(2);
});

it("checks every library record when the first ID agrees but the next one conflicts", async () => {
  const local = { ...first, id: 109 };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(batch([local, { ...local, idMal: 51 }]));
  vi.stubGlobal("fetch", transport);
  const rows = await animeByIds([109]);
  expect(rows.map((row) => row.idMal)).toEqual([50, 51]);
  expect(cachedAnime(109)).toBeNull();
  expect(transport).toHaveBeenCalledOnce();
});

it("dates each retained seasonal score when its response body arrives, even on cache hits", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 100 });
  const season = { name: "SPRING", year: 2092 } as const;
  const scored = { ...first, id: 110, averageScore: 75 };
  const repeated = { ...scored, id: 111 };
  const second = batch([{ ...repeated, averageScore: 82 }]);
  const readBody = second.json.bind(second);
  vi.spyOn(second, "json").mockImplementation(() => {
    vi.setSystemTime(300);
    return readBody();
  });
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(batch([scored, repeated], true))
    .mockResolvedValueOnce(second);
  vi.stubGlobal("fetch", transport);
  const pending = seasonalLineup(season);
  vi.setSystemTime(200);
  const rows = await pending;
  expect(rows.map((row) => row.quality)).toEqual([75, 82]);
  vi.setSystemTime(400);
  expect((await seasonalLineup(season)).map(scoreObservedAt)).toEqual([200, 300]);
  expect(transport).toHaveBeenCalledTimes(2);
});

it("keeps overlapping and expired loads of the same score distinct", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 100 });
  const season = { name: "WINTER", year: 2093 } as const;
  const scored = { ...first, id: 112, averageScore: 75 };
  let finish!: (res: Response) => void;
  const slow = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const transport = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(slow)
    .mockResolvedValueOnce(batch([scored]))
    .mockResolvedValueOnce(batch([scored]));
  vi.stubGlobal("fetch", transport);
  const pending = seasonalLineup(season);
  const library = await animeByIds([scored.id]);
  vi.setSystemTime(200);
  finish(batch([scored]));
  const original = await pending;
  vi.setSystemTime(3_600_300);
  const refreshed = await seasonalLineup(season);
  expect(library.map(scoreObservedAt)).toEqual([100]);
  expect(original.map(scoreObservedAt)).toEqual([200]);
  expect(refreshed.map(scoreObservedAt)).toEqual([3_600_300]);
  expect(transport).toHaveBeenCalledTimes(3);
});

it("leaves unrated, copied, edited and independently parsed scores undated", async () => {
  const scored = { ...first, id: 113, averageScore: 75 };
  const media = [
    scored,
    { ...scored, id: 114, averageScore: null },
    { ...scored, id: 115, averageScore: 0 },
  ];
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(batch(media)));
  const [rated, ...unrated] = await animeByIds([113, 114, 115]);
  if (!rated) throw Error("Missing scored row");
  expect(unrated.map(scoreObservedAt)).toEqual([undefined, undefined]);
  expect(scoreObservedAt({ ...rated })).toBeUndefined();
  const parsed = parseLineup({ data: { Page: { media: [scored] } } }).media;
  expect(parsed.map(scoreObservedAt)).toEqual([undefined]);
  expect(JSON.stringify([rated])).toEqual(JSON.stringify(parsed));
  rated.id = 116;
  expect(scoreObservedAt(rated)).toBeUndefined();
  rated.id = scored.id;
  rated.quality = 80;
  expect(scoreObservedAt(rated)).toBeUndefined();
});
