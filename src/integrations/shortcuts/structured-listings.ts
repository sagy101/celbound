import { z } from "zod";
import type { ShortcutTarget } from "../../lib/shortcut";
import { plainEpisodeName } from "./episode-name";
import {
  trustedTitles,
  normalized,
  identifyEpisode,
  type Listing,
  type ListingKind,
} from "./episode-evidence";

const id = z.union([
  z.int().positive(),
  z
    .string()
    .regex(/^\d{1,5}$/)
    .transform(Number),
]);
const series = z.object({ name: z.string().max(500) });
const season = z.object({ seasonNumber: id, partOfSeries: series.optional() });
const record = z.object({
  "@id": z.string().max(1024).optional(),
  "@type": z.enum(["TVEpisode", "TVSeason", "TVSeries"]),
  name: z.string().max(500).optional(),
  datePublished: z.string().optional().catch(undefined),
  url: z.string().max(1024).optional(),
  partOfSeries: series.optional(),
  partOfSeason: season.optional(),
  seasonNumber: id.optional(),
  episodeNumber: id.optional(),
});

type Data = z.core.util.JSONType;

function identifyRecord(
  data: z.infer<typeof record>,
  target: ShortcutTarget,
  parent?: ListingKind,
): Listing | "conflict" | null {
  const { partOfSeason, partOfSeries, seasonNumber, episodeNumber } = data;
  const kind =
    data["@type"] === "TVSeries" ? "series" : data["@type"] === "TVSeason" ? "season" : "episode";
  if (parent && (kind === "series" || (parent === "season" && kind !== "episode"))) return null;
  const names = [
    kind === "series" ? data.name : undefined,
    partOfSeries?.name,
    partOfSeason?.partOfSeries?.name,
  ].filter((name) => name !== undefined);
  const seasons = [seasonNumber, partOfSeason?.seasonNumber].filter(
    (number) => number !== undefined,
  );
  if (
    names.some(
      (name) => !trustedTitles(target).some((title) => normalized(name) === normalized(title)),
    ) ||
    new Set(seasons).size > 1
  )
    return "conflict";

  // Some TVEpisode records repeat the full episode heading as their name.
  // Only an exact restatement of independently supplied metadata carries no subtitle.
  const display =
    partOfSeries &&
    episodeNumber &&
    data.name &&
    normalized(data.name) === normalized(partOfSeries.name + " - Episode " + String(episodeNumber));
  const subtitle = display ? undefined : data.name;
  const known = names.length > 0 || !!parent;
  const number = seasons[0] ?? (parent === "season" ? target.season : undefined);
  if (kind === "episode" && known && number && episodeNumber)
    return identifyEpisode(target, number, episodeNumber, subtitle) ?? "conflict";

  // Incomplete metadata can veto a conflicting heading but cannot certify an episode.
  if (number && number !== target.season) return "conflict";
  if (episodeNumber && episodeNumber !== target.episode) return "conflict";
  if (
    kind === "episode" &&
    subtitle &&
    target.name &&
    plainEpisodeName(subtitle) !== plainEpisodeName(target.name)
  )
    return "conflict";
  if (!known || kind === "episode" || (kind === "season" && !number)) return null;
  const year = kind === "series" && data.datePublished?.match(/^((?:19|20)\d{2})(?:-|$)/)?.[1];
  const label = year ? target.title + " (" + year + ")" : (data.name ?? target.title);
  return { kind, label };
}

// Follow only explicit relationships. A recommendation alongside an unrelated
// show is never evidence for the identity of the page itself.
export function structuredListings(values: Data[], target: ShortcutTarget, page: string) {
  const self: Listing[] = [];
  const children: Listing[] = [];
  let conflict = false;
  function inspect(value: Data | undefined, primary: boolean, parent?: ListingKind) {
    if (Array.isArray(value)) {
      for (const item of value) if (!Array.isArray(item)) inspect(item, primary, parent);
      return;
    }
    if (!value || typeof value !== "object") return;
    if (
      primary &&
      typeof value["@type"] === "string" &&
      ["Product", "NewsArticle", "Article", "Book", "Movie"].includes(value["@type"])
    )
      conflict = true;
    const parsed = record.safeParse(value);
    if (!parsed.success) return;
    const data = parsed.data;
    const { url } = data;
    if ([url, data["@id"]].some((ref) => ref && URL.parse(ref, page)?.href.split("#")[0] !== page))
      primary = false;
    const verified = identifyRecord(data, target, parent);
    if (verified === "conflict") {
      if (primary) conflict = true;
      return;
    }
    if (!verified) return;
    const { kind } = verified;
    if (primary) self.push({ ...verified, url });
    else if (url) children.push({ ...verified, url });
    if (kind === "series" && !parent) inspect(value.containsSeason, false, "series");
    if (kind === "season" || (kind === "series" && !parent)) inspect(value.episode, false, kind);
  }
  for (const item of values) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    if (item["@type"] === "ItemList" && Array.isArray(item.itemListElement)) {
      for (const li of item.itemListElement) {
        if (li && typeof li === "object" && !Array.isArray(li)) inspect(li.item ?? li, false);
      }
    } else inspect(item.mainEntity ?? item, true);
  }
  return { self, children, conflict };
}
