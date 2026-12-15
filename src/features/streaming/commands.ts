import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { seriesDestinations } from "../../integrations/wikidata/series";
import { getSeriesEntity, getWatchProviders } from "../../integrations/tmdb/client";
import { countryCode } from "../../integrations/tmdb/schemas";
import { servicesFor, supportedCountries } from "./catalog";
import { regionalListings, type Service } from "./listings";
import { sharedRead } from "./shared-read";
import { seasonListings, seasonTarget } from "./season-listings";
import { getShow } from "../show/library";
import { episodeRequest, requestedTarget, type EpisodeChoice } from "./episode-request";

// Private progress stays separate from public catalog requests and caches.
const currentTarget = createServerFn({ method: "POST" })
  .validator(episodeRequest)
  .handler(({ data }) =>
    requestedTarget(getShow(data.id), new Date().toISOString().slice(0, 10), data),
  );

export function readTarget(id: number, season?: number, choice?: EpisodeChoice) {
  return currentTarget({ data: { id, season, choice } });
}

const seriesOffers = createServerFn({ method: "GET" })
  .validator(z.int().positive())
  .handler(async ({ data }) => regionalListings(data, await getWatchProviders(data)));

export const whereToWatch = sharedRead((id: number) => seriesOffers({ data: id }));

const seasonOffers = createServerFn({ method: "GET" })
  .validator(seasonTarget)
  .handler(({ data }) => seasonListings(data));

export const whereToWatchSeason = sharedRead((data: z.infer<typeof seasonTarget>) =>
  seasonOffers({ data }),
);

const destinations = createServerFn({ method: "GET" })
  .validator(z.int().positive())
  .handler(({ data }) => seriesDestinations(data, getSeriesEntity));
export const resolveSeries = sharedRead((id: number): Promise<Partial<Record<number, string>>> =>
  destinations({ data: id }),
);

const services = createServerFn({ method: "GET" })
  .validator(countryCode)
  .handler(({ data }) => servicesFor(data));
export const listServices = sharedRead((country: string): Promise<Service[]> =>
  services({ data: country }),
);
export const listCountries = createServerFn({ method: "GET" }).handler(() => supportedCountries());
