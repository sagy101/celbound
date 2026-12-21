import { useShelfHeights, type ShelfContent } from "./shelf-heights";
import { turnShelf } from "./shelf-turn";
import { watchShelfRotation } from "./shelf-rotation";
import { useLayoutEffect, useRef } from "react";
import { revealShelfFocus } from "./shelf-focus";
import { returnAnchor, useShelfReturn } from "./use-shelf-return";

const shelfInset = 4;

interface Place {
  tile: Element;
  top: number;
  at: number;
  layout: string;
  keyboard?: boolean;
}

// Orientation changes can hide a focused title behind the toolbar or bottom tabs.
function titleOffset(tile: Element, toolbar: HTMLElement | null, layout: string) {
  const box = tile.getBoundingClientRect();
  const edge = toolbar?.getBoundingClientRect().bottom ?? 0;
  const name = layout === "Spines" ? tile.querySelector("h3")?.getBoundingClientRect() : null;
  const probe = name ? name.top + name.height / 2 : Math.max(box.top, edge) + 22;
  if (probe < box.bottom && tile.contains(document.elementFromPoint(box.x + box.width / 2, probe)))
    return 0;
  return box.top - edge - shelfInset;
}

function revealTitle(tile: Element, toolbar: HTMLElement | null, layout: string) {
  const top = titleOffset(tile, toolbar, layout);
  if (!top) return false;
  window.scrollBy({ top, behavior: "instant" });
  return true;
}

// The same keyed tile survives the switch. Its column can change, as can the number of rows.
export function useShelfPlace(layout: string, content: ShelfContent) {
  const heights = useShelfHeights(content);
  const toolbar = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const place = useRef<Place | null>(null);
  // Back can cancel a pending Show before the shelf unmounts. Capture
  // the chosen column here as well as on a later history remount.
  const { arrival, openSeries, clear, bookmark, setBookmark } = useShelfReturn(
    layout,
    (tile, top) => {
      place.current = { tile, top, layout, at: window.scrollY };
    },
  );

  useLayoutEffect(() => {
    if (!arrival) return;
    // TanStack restores the document offset first. Anchor the actual title, even if its row moved.
    const frame = requestAnimationFrame(() => {
      arrival.consume();
      const link = grid.current?.querySelector<HTMLAnchorElement>("#shelf-bookmark");
      const tile = link?.closest("li");
      if (!link || !tile) return;
      if (document.activeElement !== document.body && document.activeElement !== link) return;
      const anchor = returnAnchor(tile, arrival.layout, arrival.keyboard);
      window.scrollBy({
        top: anchor.getBoundingClientRect().top - arrival.anchorTop,
        behavior: "instant",
      });
      if (arrival.keyboard && arrival.layout === "Posters")
        revealShelfFocus(link, toolbar.current, "return");
      else revealTitle(tile, toolbar.current, arrival.layout);
      // Focus records the reading position. Rotation can precede the scroll event.
      link.focus({ preventScroll: true });
      place.current = {
        tile,
        top: tile.getBoundingClientRect().top,
        at: window.scrollY,
        layout: arrival.layout,
        keyboard: arrival.keyboard,
      };
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [arrival]);

  useLayoutEffect(() => {
    const book = place.current?.tile;
    if (book?.isConnected && grid.current) return turnShelf(grid.current, book, layout);
  }, [layout]);

  // Preserve the pre-resize position across parent renders. Reconnect when the shelf changes.
  useLayoutEffect(() => {
    if (!grid.current || !toolbar.current) return;
    return watchShelfRotation(
      grid.current,
      toolbar.current,
      layout,
      heights.clear,
      (tile, keyboard) => {
        place.current = {
          tile,
          top: tile.getBoundingClientRect().top,
          at: window.scrollY,
          layout,
          keyboard,
        };
      },
    );
  }, [layout, heights, content.filter, content.query, content.sort]);

  function forget() {
    clear();
    setBookmark(null);
    place.current = null;
  }

  function remember() {
    findBook();
    heights.prepare(place.current?.tile, layout);
  }

  function findBook() {
    const previous = place.current;
    // Back can adjust the document offset after focus. Keep the chosen column while its
    // volume remains in view, even if the first visible tile is a different series.
    if (previous?.tile.isConnected) {
      // Recent activity may move a book without changing the document offset.
      const { top, bottom } = previous.tile.getBoundingClientRect();
      if (
        bottom > 0 &&
        top < innerHeight &&
        (previous.at === window.scrollY ||
          titleOffset(previous.tile, toolbar.current, layout) === 0)
      ) {
        // Back can nudge the scroll within the gap below the toolbar.
        // Keep the original crop until the reader scrolls beyond that inset.
        if (Math.abs(previous.at - window.scrollY) > shelfInset) {
          place.current = { ...previous, at: window.scrollY, top, layout };
        }
        setBookmark(Number(previous.tile.getAttribute("data-volume")));
        return;
      }
    }
    forget();
    const list = grid.current,
      bar = toolbar.current;
    if (!list || !bar) return;
    const edge = bar.getBoundingClientRect().bottom;
    if (list.getBoundingClientRect().top >= edge) return;
    for (const tile of list.children) {
      if (!tile.hasAttribute("data-volume")) continue;
      const { top, bottom } = tile.getBoundingClientRect();
      if (bottom <= edge) continue;
      // Leave room for the fixed mobile navigation and enough of the cover to identify it.
      if (top >= innerHeight - 112) break;
      if (!place.current || top >= edge) {
        place.current = { tile, top, at: window.scrollY, layout };
        setBookmark(Number(tile.getAttribute("data-volume")));
      }
      if (top >= edge) break;
    }
  }

  useLayoutEffect(() => {
    const saved = place.current,
      bar = toolbar.current;
    if (!saved?.tile.isConnected || !bar) return;
    // A short viewport may only have part of one row. Reveal it, then restore the crop on return.
    const top =
      layout === saved.layout
        ? saved.top
        : Math.max(bar.getBoundingClientRect().bottom + shelfInset, saved.top);
    window.scrollBy({ top: saved.tile.getBoundingClientRect().top - top, behavior: "instant" });
    // A cover can be in view while its caption is below the tabs. Keep the
    // original crop for the trip back, even when the title needs more room.
    const openingPoster = layout === "Posters" && saved.layout === "Spines";
    if ((saved.keyboard || openingPoster) && saved.tile instanceof HTMLElement) {
      revealShelfFocus(saved.tile, bar, "return");
    } else if (saved.top >= innerHeight - 112) {
      revealTitle(saved.tile, bar, layout);
      saved.top = saved.tile.getBoundingClientRect().top;
    }
    saved.at = window.scrollY;
  }, [layout]);

  function restart() {
    forget();
    const shelf = toolbar.current?.parentElement;
    if (shelf && shelf.getBoundingClientRect().top < 0)
      shelf.scrollIntoView({ behavior: "instant" });
  }

  return { toolbar, grid, remember, restart, bookmark, openSeries };
}
