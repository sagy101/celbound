import type { Destination, Resolution, ShortcutTarget } from "../../lib/shortcut";
import type { ShortcutObservation } from "../../lib/shortcut-observation";
import type { Listing, ListingKind } from "./episode-evidence";
import type { Release } from "./release-page";
import { conflictingSelector } from "./episode-url";

function destinations(rows: Map<string, Destination>) {
  const options = Array.from(rows.values()).slice(0, 3);
  const hints = options.map((row) =>
    new URL(row.href).pathname.split("/").find((part) => /^\d{1,8}$/.test(part)),
  );
  const distinct =
    hints.every((hint) => hint !== undefined) && new Set(hints).size === options.length;
  return options.map((row, index) => {
    if (!options.some((other) => other !== row && other.label === row.label)) return row;
    const id = distinct ? hints[index] : undefined;
    return { ...row, label: row.label + " · #" + (id ?? String(index + 1)) };
  });
}

export interface Matches {
  shows: Map<string, Destination>;
  episodes: Map<string, Destination>;
  alternatives: Map<string, Destination>;
}

// Only release pages can provide more links. An episode or alternate
// numbering, even one we reject, ends traversal of that branch.
export function addMatch(
  { shows, episodes, alternatives }: Matches,
  href: string,
  primary: Listing,
  kind: ListingKind | "search",
  release: Release | undefined,
  target: ShortcutTarget,
  evidence: ShortcutObservation,
) {
  if (primary.kind === "episode" && conflictingSelector(href, target)) {
    evidence.reason = "selector-conflict";
    return true;
  }
  const label = primary.label
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .trim()
    .slice(0, 160);
  if (primary.kind === "episode" || primary.kind === "choice") {
    const group = primary.kind === "episode" ? episodes : alternatives;
    group.set(href, { href, label });
    return true;
  }
  if (
    primary.kind === "series" &&
    (kind === "series" || kind === "search" || (kind === "season" && release))
  ) {
    shows.set(href, { href, label });
    evidence.seriesConfirmed = true;
    if (!evidence.episodeLink && !evidence.selectorTried)
      evidence.reason = target.episode ? "missing-episode" : "series";
  }
  return false;
}

export function resolve(
  { shows, episodes, alternatives }: Matches,
  editions: boolean,
  competingEpisodes: boolean,
  evidence: ShortcutObservation,
): Resolution | null {
  if (competingEpisodes || episodes.size > 1) evidence.reason = "competing-episodes";
  if (competingEpisodes && episodes.size < 2)
    return shows.size ? { kind: "series", links: destinations(shows) } : null;
  if (editions || shows.size > 1) evidence.reason = "ambiguous-edition";
  if (editions) return shows.size > 1 ? { kind: "choices", links: destinations(shows) } : null;
  if (alternatives.size === 1 && !episodes.size) {
    evidence.reason = "alternate-numbering";
    return { kind: "choices", links: destinations(alternatives) };
  }
  const options = episodes.size ? episodes : shows;
  if (!options.size) return null;
  const links = destinations(options);
  if (links.length > 1) return { kind: "choices", links };
  return { kind: episodes.size ? "episode" : "series", links };
}
