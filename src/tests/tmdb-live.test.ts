import { expect, it } from "vitest";
import { servicesFor, supportedCountries } from "../features/streaming/catalog";
import { regionalListings } from "../features/streaming/listings";
import { getTVDetails, getWatchProviders, searchTV } from "../integrations/tmdb/client";

it.skipIf(process.env.LIVE_TMDB !== "1")(
  "reads public TV search, season metadata and watch providers through the production client",
  async () => {
    const id = 1399; // Public TMDB TV ID for Game of Thrones.
    const [search, details, providers] = await Promise.all([
      searchTV("Game of Thrones"),
      getTVDetails(id),
      getWatchProviders(id),
    ]);
    expect(search.results.some((show) => show.id === id)).toBe(true);
    expect(
      details.seasons.some((season) => season.season_number > 0 && season.episode_count > 0),
    ).toBe(true);
    expect(providers.id).toBe(id);
    const regions = await supportedCountries();
    const listings = regionalListings(id, providers);
    const market = regions.find((region) => listings[region]?.offers.length);
    if (!market) throw Error("No verified regional TV listing");
    const services = await servicesFor(market);
    const ids = new Set(services.map((service) => service.id));
    expect(
      listings[market]?.offers.some((offer) => offer.providers?.some(({ id }) => ids.has(id))),
    ).toBe(true);
  },
  20000,
);
