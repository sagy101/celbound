import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";

const running = new WeakMap<Element, () => void>();
const timing = { duration: 210, easing: "cubic-bezier(.17,.8,.23,1)" };
const visible = (box: DOMRect) => box.top < innerHeight && box.bottom > 0;

// The next panel can be taller. Follow its lower edge to keep its label clear.
function cut(page: Element, origin: DOMRect, stock: string) {
  const strip = document.createElement("span");
  strip.className = "lineup-cut";
  strip.setAttribute("aria-hidden", "true");
  Object.assign(strip.style, {
    top: String(origin.bottom - 2) + "px",
    left: String(origin.left) + "px",
    width: String(origin.width) + "px",
    backgroundColor: stock,
  });
  page.append(strip);
  const animation = strip.animate(
    [
      { clipPath: "inset(0 0 0 0)" },
      { clipPath: "inset(0 100% 0 0)", translate: "-12px", rotate: "2deg" },
    ],
    { duration: 170, easing: "ease-in", fill: "forwards" },
  );
  return { strip, animation };
}

// Snapshot only a deliberate edit. A background refresh or a late save for
// a filtered-out card must never play a dismissal against its replacement.
export function lineupChange(source: HTMLElement, action: "dismiss" | "filter" | "more") {
  const page = source.closest(".discover-page");
  const section = source.closest("section");
  if (!page || !section || !source.isConnected || !canAnimate()) return;
  running.get(page)?.();
  const rows = () => [...section.querySelectorAll<HTMLElement>(".discover-card, .discover-empty")];
  const previous = rows();
  const before = new Map(
    previous.map((el) => [el, { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth }]),
  );
  const stocks = previous.map((el) =>
    el.matches("article") ? getComputedStyle(el).backgroundColor : null,
  );
  const slot = previous.findIndex((el) => el.contains(source));
  const departing = action === "dismiss" && visible(source.getBoundingClientRect());
  const stock = getComputedStyle(source).getPropertyValue("--stock");
  return () => {
    const after = rows();
    const incoming = after[slot] ?? after.at(-1);
    const anchor = (
      incoming?.querySelector(".discover-dismiss") ?? incoming
    )?.getBoundingClientRect();
    const tear = departing && anchor && visible(anchor) ? cut(page, anchor, stock) : null;
    const animations = tear ? [tear.animation] : [];
    for (const [index, row] of after.entries()) {
      if (!visible(row.getBoundingClientRect())) continue;
      const old = before.get(row);
      const along = old?.y === row.offsetTop;
      if (along && old.x === row.offsetLeft && old.width === row.offsetWidth && action !== "filter")
        continue;
      // Carry the paper colour at this slot while the next cover prints.
      const paper = stocks[index];
      if (paper && row.matches("article") && previous[index] !== row)
        animations.push(
          row.animate(
            [
              { backgroundColor: paper },
              { backgroundColor: getComputedStyle(row).backgroundColor },
            ],
            timing,
          ),
        );
      // Keep all controls, including the transparent story link, stationary.
      const art = row.matches("article")
        ? row.querySelector(".discover-plate > :is(img, span)")
        : row;
      if (!art) continue;
      const from = along ? (old.x < row.offsetLeft ? "-18px" : "18px") : "0 22px";
      animations.push(
        art.animate(
          [
            { translate: from, opacity: 0.5 },
            { translate: "0px", opacity: 1 },
          ],
          timing,
        ),
      );
    }
    settle(page, animations, tear?.strip);
  };
}

function settle(page: Element, animations: Animation[], strip?: HTMLElement) {
  if (!animations.length) return;
  const cancel = () => {
    strip?.remove();
    for (const animation of animations) animation.cancel();
  };
  running.set(page, cancel);
  const release = observeMotion(cancel);
  document.addEventListener("pointerdown", cancel, true);
  document.addEventListener("keydown", cancel, true);
  void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
    strip?.remove();
    release();
    document.removeEventListener("pointerdown", cancel, true);
    document.removeEventListener("keydown", cancel, true);
    if (running.get(page) === cancel) running.delete(page);
  });
}
