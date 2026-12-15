import { providerDomain } from "../../integrations/wikidata/providers";
import type { Service } from "./listings";

// Use only the resolved provider coordinates. Never infer an offset from watch progress.
export function providerSearch(
  service: Pick<Service, "id" | "name">,
  target: { title: string; season: number; episode: number } | { title: string; seriesOnly: true },
): { href: string; label: string } | undefined {
  const domain = providerDomain(service);
  if (!domain) return;
  const title = target.title.trim();
  // A quote within a title must not end the search phrase.
  const phrase = title.replace(/["\s]+/g, " ").trim();
  if (!phrase) return;
  const url = new URL("https://www.google.com/search");
  if ("seriesOnly" in target) {
    url.searchParams.set("q", `site:${domain} "${phrase}"`);
    return { href: url.href, label: `Search Google for the series ${title} on ${service.name}` };
  }
  const { season, episode } = target;
  if (!Number.isSafeInteger(season) || season <= 0) return;
  if (!Number.isSafeInteger(episode) || episode <= 0) return;
  const scope = `season ${String(season)}`;
  const number = `episode ${String(episode)}`;
  url.searchParams.set("q", `site:${domain} "${phrase}" "${scope}" "${number}"`);
  return {
    href: url.href,
    label: `Search Google for ${title}, ${scope} ${number} on ${service.name}`,
  };
}
