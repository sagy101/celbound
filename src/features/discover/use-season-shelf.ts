import { useLayoutEffect } from "react";
import { useEntryText } from "../../ui/entry-memory";
import { categoryTarget, themes, spreadSize, type Theme } from "./themes";
import type { DiscoverCard } from "./types";

// Assign slots before hiding a title. A late save on spread one must not
// unmount the open listings or split the preview binding on spread two.
function spreads(cards: DiscoverCard[], hidden: ReadonlySet<number>) {
  const available: { number: number; picks: DiscoverCard[] }[] = [];
  for (let i = 0; i < cards.length; i += spreadSize) {
    const picks = cards.slice(i, i + spreadSize).filter((card) => !hidden.has(card.id));
    if (picks.length) available.push({ number: i / spreadSize + 1, picks });
  }
  return available;
}

// Additional cards stay out of For You. Use the published order and count
// distinct series across both sources, even when they have multiple releases.
function topUp(
  source: DiscoverCard[],
  reserved: DiscoverCard[],
  theme: Theme,
  hidden: ReadonlySet<number>,
  required: number,
) {
  const result: DiscoverCard[] = [];
  if (theme === "For You" || required <= 0) return result;
  const ids = new Set(reserved.map((card) => card.id));
  const shows = new Set(reserved.map((card) => card.tmdbId));
  for (const card of source) {
    if (
      card.inLibrary ||
      card.categoryEligible === false ||
      !card.themes?.includes(theme) ||
      hidden.has(card.id) ||
      ids.has(card.id) ||
      shows.has(card.tmdbId)
    )
      continue;
    ids.add(card.id);
    shows.add(card.tmdbId);
    result.push(card);
    if (result.length === required) break;
  }
  return result;
}

export function useSeasonShelf(
  cards: DiscoverCard[],
  hidden: ReadonlySet<number>,
  storyId: number | null,
  categoryPicks: DiscoverCard[] = [],
  archive: DiscoverCard[] = [],
) {
  const [saved, save] = useEntryText("season-spread", "");
  const [name, number] = saved.split("/");
  // A linked supplement has no place in For You. Keep the reader's chosen
  // category when it matches, otherwise open the first category it earned.
  const primary = cards.find((card) => card.id === storyId);
  const linked =
    storyId !== null && !hidden.has(storyId)
      ? (primary ?? categoryPicks.find((card) => card.id === storyId))
      : undefined;
  const savedTheme = themes.find((t) => t === name) ?? "For You";
  const theme =
    !linked || linked.themes?.includes(savedTheme)
      ? savedTheme
      : primary
        ? "For You"
        : (linked.themes?.[0] ?? "For You");
  const items = theme === "For You" ? cards : cards.filter((card) => card.themes?.includes(theme));
  const available = spreads(items, hidden);
  const count = available.reduce((sum, spread) => sum + spread.picks.length, 0);
  const extra = topUp(categoryPicks, cards, theme, hidden, categoryTarget - count);
  const earlier = topUp(
    archive,
    [...cards, ...categoryPicks],
    theme,
    hidden,
    categoryTarget - count - extra.length,
  );
  // Save the absolute bookmark but number and turn only the spreads still in print.
  const restored = Number(number);
  const target =
    linked && primary
      ? 1 + Math.floor(items.indexOf(linked) / spreadSize)
      : theme === name && Number.isSafeInteger(restored) && restored > 0
        ? restored
        : 1;
  const next = available.findIndex((spread) => spread.number >= target);
  const pages = Math.max(1, available.length);
  const page = next < 0 ? pages : next + 1;
  function select(nextTheme: Theme, position = 1) {
    save(nextTheme + "/" + String(position));
  }

  const bookmark = linked ? theme + "/" + String(target) : null;
  useLayoutEffect(() => {
    if (bookmark && bookmark !== saved) save(bookmark);
  }, [bookmark, saved, save]);
  return {
    theme,
    page,
    pages,
    choices: themes,
    picks: [...(available[page - 1]?.picks ?? []), ...extra],
    earlier,
    select,
    turn: (direction: number) => {
      const destination = available[(page - 1 + direction + pages) % pages];
      if (destination) select(theme, destination.number);
    },
  };
}

export type Shelf = ReturnType<typeof useSeasonShelf>;
