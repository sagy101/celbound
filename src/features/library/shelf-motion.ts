import { useLayoutEffect, useRef, type RefObject } from "react";
import { canAnimate } from "../../ui/effects/motion-policy";
import { rollWatch, stampWatch, stopWatch } from "../../ui/watch-motion";

type Shelf = RefObject<HTMLUListElement | null>;

export function markSpine(grid: Shelf, id: number, forward: boolean, undo = false) {
  if (!canAnimate()) return;
  const row = grid.current?.querySelector('[data-volume="' + String(id) + '"][data-spine]');
  if (!row) return;
  stopWatch(row);
  const tick =
    row.querySelector(forward ? "[data-watch] > span" : "[data-unwatch] > span") ??
    row.querySelector(".library-progress");
  if (tick) stampWatch(tick, forward, undo);
  for (const number of row.querySelectorAll("button b,.library-progress > span"))
    rollWatch(number, forward);
}

// Only print the exposed jackets. Reading the shelf should stay cheap even with years of shows.
export function useShelfMotion(
  grid: Shelf,
  toolbar: RefObject<HTMLElement | null>,
  layout: string,
  sort: string,
  filter: string,
  query: string,
) {
  const last = useRef({ layout, sort, filter, query });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { layout, sort, filter, query };
    const turning = before.layout !== layout;
    if (
      !canAnimate() ||
      (!turning && before.sort === sort && before.filter === filter && before.query === query)
    )
      return;
    const effects: Animation[] = [];
    const duration = turning ? 285 : 185;
    const easing = "cubic-bezier(.18,.76,.28,1)";
    const direction = layout === "Spines" ? 1 : -1;
    const blank = toolbar.current?.nextElementSibling;
    if (blank?.matches(".library-no-results"))
      effects.push(
        blank.animate([{ translate: "0 -8px", opacity: 0.35 }, {}], { duration, easing }),
      );
    const edge = toolbar.current?.getBoundingClientRect().bottom ?? 0;
    const shelf = grid.current;
    if (shelf) {
      // The document may be deep in the shelf after keeping a bookmark.
      const tiles = shelf.children;
      for (let i = 0; i < tiles.length; i++) {
        const tile = tiles.item(i);
        if (!tile) continue;
        const box = tile.getBoundingClientRect();
        if (box.top > innerHeight) break;
        if (box.bottom <= edge) continue;
        const art = tile.querySelector(".show-print-poster");
        if (!art) continue;
        const from = turning
          ? "perspective(500px) rotateY(" + String(direction * 62) + "deg)"
          : before.sort !== sort
            ? "translateY(14px)"
            : "translateX(-9px)";
        effects.push(
          art.animate(
            [
              { transform: from, opacity: 0.52 },
              { transform: "none", opacity: 1 },
            ],
            { duration, easing, delay: Math.min(60, 8 * effects.length), fill: "backwards" },
          ),
        );
      }
    }
    return () => {
      for (const effect of effects) effect.cancel();
    };
  }, [grid, toolbar, layout, sort, filter, query]);
}
