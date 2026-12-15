import { z } from "zod";
import { afterEach, expect, it, vi } from "vitest";
import { publicCatalog, warmCatalog } from "./catalog";
import { animeByIds, calendarSeasons, seasonalLineup } from "../../integrations/anilist/client";
import { loadIdMap } from "../../integrations/idmap/client";
import idMap from "../../../tests/fixtures/discover/id-map.json";
import winter from "../../../tests/fixtures/discover/winter.json";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("only prepares the two public seasons and TV map, sharing pending reads with real visits", async () => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2028-12-31T23:59:58Z"));
  const transport = vi.fn<typeof fetch>(async (input, options) => {
    const request = new Request(input, options);
    if (request.url.includes("raw.githubusercontent.com")) return Response.json(idMap);
    const { query, variables } = z
      .object({
        query: z.string(),
        variables: z.strictObject({ page: z.number(), season: z.string(), year: z.number() }),
      })
      .parse(await request.json());
    expect(query).toMatch(/^query Season/);
    expect(Object.keys(variables).sort()).toEqual(["page", "season", "year"]);
    return Response.json(winter);
  });
  vi.stubGlobal("fetch", transport);
  warmCatalog();
  warmCatalog();
  expect(transport).toHaveBeenCalledTimes(3);
  const [mapping, current, next] = await Promise.all([
    loadIdMap(),
    seasonalLineup({ name: "FALL", year: 2028 }),
    seasonalLineup({ name: "WINTER", year: 2029 }),
  ]);
  expect(mapping.size).toBeGreaterThan(0);
  expect(current.length).toBeGreaterThan(0);
  expect(next.length).toBeGreaterThan(0);
  expect(transport).toHaveBeenCalledTimes(3);
  vi.setSystemTime(new Date("2029-01-01T00:00:01Z"));
  warmCatalog();
  expect(transport).toHaveBeenCalledTimes(4);
  await seasonalLineup({ name: "SPRING", year: 2029 });
});

it("backs off failed preparation without blocking a deliberate visit or leaking provider errors", async () => {
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-03-01T00:00:00Z"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(idMap))
    .mockRejectedValueOnce(new Error("private upstream detail"))
    .mockResolvedValueOnce(Response.json(winter))
    .mockResolvedValueOnce(Response.json(winter));
  vi.stubGlobal("fetch", transport);
  warmCatalog();
  await vi.waitFor(() => {
    expect(warn).toHaveBeenCalledOnce();
  });
  expect(JSON.stringify(warn.mock.calls)).not.toContain("private upstream detail");
  warmCatalog();
  expect(transport).toHaveBeenCalledTimes(3);
  expect((await seasonalLineup({ name: "WINTER", year: 2030 })).length).toBeGreaterThan(0);
  expect(transport).toHaveBeenCalledTimes(4);
});

it.each([undefined, "", "0", "true", " 1"])(
  "keeps background, seasonal and library requests offline for %s",
  async (setting) => {
    // Expire the ID map from earlier opt-in checks so an unexpected lookup is visible.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2081-01-01"));
    vi.stubEnv("ANILIST_ENABLED", setting);
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(winter)));
    vi.stubGlobal("fetch", fetcher);
    const seasons = calendarSeasons(new Date());
    warmCatalog();
    expect(fetcher).not.toHaveBeenCalled();
    await expect(async () => publicCatalog(seasons)).rejects.toThrow(/AniList is off/);
    await expect(seasonalLineup(seasons[0])).rejects.toThrow(/AniList is off/);
    await expect(animeByIds([42])).rejects.toThrow(/AniList is off/);
    expect(fetcher).not.toHaveBeenCalled();
  },
);
