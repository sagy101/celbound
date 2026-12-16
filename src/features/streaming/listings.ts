import { tmdbImageUrl } from "../../integrations/tmdb/image";
import type { getWatchProviders } from "../../integrations/tmdb/client";
import type { WatchProvider } from "../../integrations/tmdb/schemas";
type ProviderResponse = Awaited<ReturnType<typeof getWatchProviders>>;
export interface Service {
  id: number;
  name: string;
  logo: string | null;
}
interface Offer {
  label: string;
  services: string[];
  providers?: Service[];
}
export type Listings = Record<string, { link: string; offers: Offer[] }>;
const kinds = [
  ["flatrate", "Subscription"],
  ["free", "Free"],
  ["ads", "With ads"],
  ["rent", "Rent"],
  ["buy", "Buy"],
] as const;

export function serviceList(rows: WatchProvider[], first?: string): Service[] {
  const byId = new Map<number, Service>();
  const ambiguous = new Set<number>();
  for (const { provider_id: id, provider_name: name, logo_path: path } of rows) {
    const existing = byId.get(id);
    if (existing && existing.name !== name) {
      byId.delete(id);
      ambiguous.add(id);
    }
    if (existing || ambiguous.has(id)) continue;
    const logo =
      path && /^\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(path) ? tmdbImageUrl("w92", path) : null;
    byId.set(id, { id, name, logo });
  }
  return [...byId.values()].sort(
    (a, b) =>
      Number(b.name === first) - Number(a.name === first) ||
      a.name.localeCompare(b.name) ||
      a.id - b.id,
  );
}

// Only TMDB's guide for this TV series and this market is a verified destination.
const guide =
  /^https:\/\/www\.themoviedb\.org\/tv\/([1-9]\d*)(?:-[\p{L}\p{N}\p{M}_-]+)?\/watch\?locale=([A-Z]{2})$/u;
export function regionalListings(id: number, response: ProviderResponse): Listings {
  if (id !== response.id) throw new Error("TMDB returned a different series.");
  const result: Listings = {};
  for (const [region, choices] of Object.entries(response.results)) {
    const destination = guide.exec(choices.link);
    if (destination?.[1] !== String(id) || destination[2] !== region) continue;
    const offers = kinds.flatMap(([key, label]) => {
      const providers = serviceList(choices[key] ?? [], "Crunchyroll");
      const services = providers.map((service) => service.name);
      return services.length ? [{ label, services, providers }] : [];
    });
    if (offers.length) result[region] = { link: choices.link, offers };
  }
  return result;
}
