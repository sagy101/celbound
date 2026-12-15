import { isNavigationClick } from "../../ui/navigation-click";
import { useState, type MouseEvent } from "react";
import { useEntryText } from "../../ui/entry-memory";

// A scrollbar can resize the poster above its caption between Show and Back.
// Keyboard readers follow the title. Pointer readers keep the original crop.
export function returnAnchor(tile: Element, layout: string, keyboard: boolean) {
  if (keyboard && layout === "Posters") return tile.querySelector("h3") ?? tile;
  return tile;
}

export function useShelfReturn(layout: string, onOpen: (tile: Element, top: number) => void) {
  const [saved, save] = useEntryText("opened-series", "");
  // Read once on entry. Recording the outgoing click must not move focus in the old view.
  const [arrival] = useState(() => {
    if (!saved) return null;
    const [id, top, source] = saved.split(":");
    return {
      id: Number(id),
      anchorTop: Number(top),
      keyboard: source === "keyboard",
      layout,
      consume: () => {
        save("");
      },
    };
  });

  const [bookmark, setBookmark] = useState(arrival?.id ?? null);

  function openSeries(event: MouseEvent<HTMLUListElement>) {
    if (!isNavigationClick(event) || !(event.target instanceof Element)) return;
    const link = event.target.closest("a");
    const tile = link?.closest("li");
    if (!link || !tile) return;
    const id = link.pathname.slice("/show/".length);
    const keyboard = event.detail === 0;
    const anchorTop = returnAnchor(tile, layout, keyboard).getBoundingClientRect().top;
    // Restored links can match :focus-visible even after a tap.
    save(id + ":" + String(anchorTop) + (keyboard ? ":keyboard" : ""));
    setBookmark(Number(id));
    onOpen(tile, tile.getBoundingClientRect().top);
  }

  return {
    arrival,
    bookmark,
    setBookmark,
    openSeries,
    clear: () => {
      save("");
    },
  };
}
