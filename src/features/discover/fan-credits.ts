import type { Anime } from "../../integrations/anilist/media";
import type { TvMapping } from "../../integrations/idmap/client";
import type { FinishVote, LibraryShow } from "../show/types";
import type { DiscoverCard } from "./types";

interface Fans {
  first: LibraryShow;
  shows: Set<LibraryShow>;
}

// Preserve the first edge for ranking and replay. Several seasons of one
// Library entry count as a single source when drawing archive candidates.
export function fanGroups(
  known: ReadonlyMap<number, LibraryShow>,
  mapping: ReadonlyMap<number, TvMapping>,
  seeds: readonly Anime[],
) {
  const groups = new Map<number, Fans>();
  for (const seed of seeds) {
    const entry = mapping.get(seed.id);
    const show = entry && known.get(entry.tmdbId);
    if (!show || (show.status !== "completed" && show.status !== "caught-up")) continue;
    for (const id of seed.recommendations) {
      const group = groups.get(id) ?? { first: show, shows: new Set<LibraryShow>() };
      group.shows.add(show);
      groups.set(id, group);
    }
  }
  return groups;
}

export function creditFan(
  card: DiscoverCard,
  group: Fans | undefined,
  votes: ReadonlyMap<number, FinishVote>,
): DiscoverCard {
  if (card.wildcard || !card.why.startsWith("Recommended by fans of ")) return card;
  if (!group) return withoutFanSource(card);
  const priority = (show: LibraryShow) => {
    const choice = show.status === "completed" && votes.get(show.tmdbId)?.choice;
    return choice === "up" ? 1 : choice === "down" ? -1 : 0;
  };
  let best: LibraryShow | undefined;
  for (const show of group.shows) {
    if (!show.name.trim()) continue;
    if (!best) {
      best = show;
      continue;
    }
    const difference = priority(show) - priority(best);
    if (difference > 0 || (difference === 0 && show.tmdbId < best.tmdbId)) best = show;
  }
  if (!best) return withoutFanSource(card);
  return {
    ...card,
    source: { tmdbId: best.tmdbId, title: best.name },
    why: "Recommended by fans of " + best.name,
  };
}

export function withoutFanSource(card: DiscoverCard): DiscoverCard {
  const pick = { ...card, why: "Recommended by fans" };
  delete pick.source;
  return pick;
}
