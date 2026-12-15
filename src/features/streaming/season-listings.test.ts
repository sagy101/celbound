import { afterEach, expect, it, vi } from "vitest";
import { getWatchProviders } from "../../integrations/tmdb/client";
import { regionalListings } from "./listings";
import { seasonListings, seasonTarget } from "./season-listings";

const target = { id: 41, season: 2 };
const second = { id: 876, season_number: 2 };
const details = {
  id: target.id,
  seasons: [second, { id: 424, season_number: 0 }, { id: 525, season_number: 1 }],
};
const link = "https://www.themoviedb.org/tv/41-summer/watch?locale=IL";
const service = { provider_id: 7, provider_name: "Cloud" };
const offers = { id: second.id, results: { IL: { link, flatrate: [service] } } };

function serve(show: object, listings: object = offers, status = 200) {
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  const transport = vi
    .fn<(url: URL) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(show))
    .mockResolvedValueOnce(Response.json(listings, { status }));
  vi.stubGlobal("fetch", transport);
  return transport;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("checks the selected season ID and uses its offers with the regional series guide", async () => {
  const transport = serve(details);
  expect(await seasonListings(seasonTarget.parse(target))).toEqual({
    IL: {
      link,
      offers: [
        {
          label: "Subscription",
          services: ["Cloud"],
          providers: [{ id: 7, name: "Cloud", logo: null }],
        },
      ],
    },
  });
  expect(transport.mock.calls.map(([url]) => url.href)).toEqual([
    "https://api.themoviedb.org/3/tv/41",
    "https://api.themoviedb.org/3/tv/41/season/2/watch/providers",
  ]);
});

it.each([
  { id: 0, season: 2 },
  { id: 41, season: 0 },
  { id: 41, season: -1 },
  { id: 41, season: 1.25 },
  { id: 41, season: "2" },
  { id: 41 },
  { ...target, seasonId: second.id },
])("rejects invalid or client-supplied season coordinates %j", (input) => {
  expect(seasonTarget.safeParse(input).success).toBe(false);
});

it.each([
  { ...details, id: 42 },
  { ...details, seasons: [{ id: 876, season_number: 3 }] },
  { ...details, seasons: [{ season_number: 2 }] },
  { ...details, seasons: [{ id: 0, season_number: 2 }] },
  { ...details, seasons: [second, second] },
  { ...details, seasons: [second, { ...second, id: 999 }] },
  { ...details, seasons: [second, { ...second, season_number: 3 }] },
])("sends no provider request when the series or season is unverified %j", async (show) => {
  const transport = serve(show);
  await expect(seasonListings(target)).rejects.toThrow();
  expect(transport).toHaveBeenCalledOnce();
});

it.each([target.id, target.season, 525])("rejects provider response for ID %i", async (id) => {
  serve(details, { ...offers, id });
  await expect(seasonListings(target)).rejects.toThrow(/season/i);
});

it("never promotes a missing season offer, a season-ID guide or a different market to a listing", async () => {
  const transport = serve(details, {
    id: second.id,
    results: {
      IL: { link: link.replace("41-", "876-"), flatrate: [service] },
      US: { link, free: [service] },
      JP: { link: link.replace("locale=IL", "locale=JP") },
    },
  });
  expect(await seasonListings(target)).toEqual({});
  expect(transport).toHaveBeenCalledTimes(2);
});

it("distinguishes failed lookups from a confirmed empty season without falling back", async () => {
  serve(details, { id: second.id, results: {} });
  expect(await seasonListings(target)).toEqual({});
  const transport = serve(details, {}, 503);
  await expect(seasonListings(target)).rejects.toThrow(/503/);
  expect(transport).toHaveBeenCalledTimes(2);
});

it("keeps the existing series lookup independent from season checks", async () => {
  const transport = serve({ ...offers, id: target.id });
  expect(regionalListings(target.id, await getWatchProviders(target.id)).IL?.link).toBe(link);
  expect(transport.mock.calls.map(([url]) => url.pathname)).toEqual(["/3/tv/41/watch/providers"]);
});
