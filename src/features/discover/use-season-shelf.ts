import { useLayoutEffect } from "react";
import { useEntryText } from "../../ui/entry-memory";
import { themes, spreadSize, type Theme } from "./themes";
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

export function useSeasonShelf(
  cards: DiscoverCard[],
  hidden: ReadonlySet<number>,
  storyId: number | null,
) {
  const [saved, save] = useEntryText("season-spread", "");
  const [name, number] = saved.split("/");
  const visible = cards.filter((card) => !hidden.has(card.id));
  const choices = themes.filter(
    (t) =>
      t === "For You" || (visible.length > 1 && visible.some((card) => card.themes?.includes(t))),
  );
  // Resolve a shared story before reporting the first visible roster.
  const linked = visible.find((c) => c.id === storyId);
  const theme =
    choices.find((t) => t === name && (!linked || linked.themes?.includes(t))) ?? "For You";
  const items = theme === "For You" ? cards : cards.filter((card) => card.themes?.includes(theme));
  const available = spreads(items, hidden);
  // Save the absolute bookmark but number and turn only the spreads still in print.
  const restored = Number(number);
  const target = linked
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
    choices,
    picks: available[page - 1]?.picks ?? [],
    select,
    turn: (direction: number) => {
      const destination = available[(page - 1 + direction + pages) % pages];
      if (destination) select(theme, destination.number);
    },
  };
}

export type Shelf = ReturnType<typeof useSeasonShelf>;
