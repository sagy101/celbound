import { getTVProviders, getWatchRegions } from "../../integrations/tmdb/client";
import { serviceList } from "./listings";

export async function supportedCountries() {
  const { results } = await getWatchRegions();
  return [...new Set(results.map((row) => row.iso_3166_1))].sort();
}

export async function servicesFor(country: string) {
  const { results } = await getTVProviders(country);
  return serviceList(results);
}
