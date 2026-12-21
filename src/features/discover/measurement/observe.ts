import type { TrailerInteraction } from "../../research/exposure-event";
import type { Theme } from "../themes";
type ViewKind = "dwell" | "action";
export type OnView = (view: {
  id: number;
  position: number;
  lead: boolean;
  kind: ViewKind | TrailerInteraction | "preview" | "explanation" | "browse";
  section?: "sequels" | "upcoming";
  spread?: { theme: Theme; page: number };
}) => Promise<void> | void;

export async function reportView(save: () => Promise<void> | void) {
  try {
    await save();
  } catch {
    try {
      await save();
    } catch {
      console.warn("Could not record this Discover view");
    }
  }
}

// The grid and its open story share the first view, including an in-flight save.
export function distinctViews(
  send: OnView,
  interactions: boolean | undefined,
  section?: "sequels" | "upcoming",
): OnView {
  const seen = new Set<number>();
  return async (view) => {
    const observation = section ? { ...view, section } : view;
    if (view.kind !== "dwell" && view.kind !== "action") {
      // Optional interactions can repeat. Retrying an ambiguous response would double-count it.
      if (interactions && document.visibilityState === "visible") {
        try {
          await send(observation);
        } catch {
          console.warn("Could not record this Discover interaction");
        }
      }
      return;
    }
    if (seen.has(view.id)) return;
    seen.add(view.id);
    try {
      await send(observation);
    } catch (error) {
      seen.delete(view.id);
      throw error;
    }
  };
}

const shown = (el: Element) =>
  el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

// The mast and the two receipt stacks can overlap. Deduct each clipped
// rectangle only where a later layer hasn't already covered it.
function clearArea(box: Box, covers: DOMRect[]): number {
  let area = (box.right - box.left) * (box.bottom - box.top);
  for (const [i, cover] of covers.entries()) {
    const left = Math.max(box.left, cover.left);
    const top = Math.max(box.top, cover.top);
    const right = Math.min(box.right, cover.right);
    const bottom = Math.min(box.bottom, cover.bottom);
    if (right > left && bottom > top)
      area -= clearArea({ left, top, right, bottom }, covers.slice(i + 1));
  }
  return area;
}

// A rendered card is not evidence. Only count time in the foreground with no modal above it.
export function observe(card: HTMLElement, save: (kind: ViewKind) => Promise<void> | void) {
  let visible = false,
    stopped = false;
  let timer: number | undefined;
  const view = window.visualViewport;
  const active = () =>
    card.isConnected && document.visibilityState === "visible" && !document.querySelector(":modal");
  function exposed() {
    // Chapter folds are pointer-transparent pseudo-elements, invisible to
    // the centre hit test. Wait for a full second on the settled page.
    if (!active() || document.querySelector(".mast [data-leaf]") || !shown(card)) return false;
    const rect = card.getBoundingClientRect();
    // IntersectionObserver tracks the layout viewport. Pinching and panning
    // change the visible rectangle without necessarily moving the card.
    const x = view?.offsetLeft ?? 0;
    const y = view?.offsetTop ?? 0;
    const left = Math.max(x, rect.left);
    const top = Math.max(y, rect.top);
    const right = Math.min(innerWidth, x + (view?.width ?? innerWidth), rect.right);
    let bottom = Math.min(innerHeight, y + (view?.height ?? innerHeight), rect.bottom);
    const mast = document.querySelector(".mast");
    const bar = mast && shown(mast) ? mast.getBoundingClientRect() : null;
    // Keep the hit test centred above a full-width bottom navigation bar.
    if (bar && bar.left <= left && bar.right >= right && bar.bottom >= innerHeight - 1)
      bottom = Math.min(bottom, bar.top);
    const minimum = (rect.width * rect.height) / 2;
    if (right <= left || bottom <= top || (right - left) * (bottom - top) < minimum) return false;
    // The known layers are already charged by area. Look beneath them for
    // other obstructions even when a short receipt crosses the centre.
    const notices = ".discover-notice, .undo-toast";
    const centre = document
      .elementsFromPoint((left + right) / 2, (top + bottom) / 2)
      .find((el) => !el.closest(".mast, " + notices));
    if (!centre || !card.contains(centre)) return false;
    const covers = [...document.querySelectorAll(notices)]
      .filter(shown)
      .map((el) => el.getBoundingClientRect());
    if (bar) covers.push(bar);
    return clearArea({ left, top, right, bottom }, covers) >= minimum;
  }
  const intersection = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        visible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
        update();
      }
    },
    { threshold: 0.5 },
  );
  function update() {
    if (stopped || !visible || !exposed()) {
      window.clearTimeout(timer);
      timer = undefined;
    } else {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        if (exposed()) finish("dwell");
      }, 1000);
    }
  }
  function finish(kind: ViewKind) {
    if (stopped || !active()) return;
    stop();
    void reportView(() => save(kind));
  }
  function action(event: MouseEvent) {
    if (
      event.isTrusted &&
      event.target instanceof Element &&
      event.target.closest("a,button,summary")
    )
      finish("action");
  }
  function stop() {
    stopped = true;
    window.clearTimeout(timer);
    intersection.disconnect();
    dialogs.disconnect();
    window.removeEventListener("scroll", update, true);
    window.removeEventListener("resize", update);
    view?.removeEventListener("resize", update);
    view?.removeEventListener("scroll", update);
    document.removeEventListener("visibilitychange", update);
    card.removeEventListener("click", action, true);
  }
  const dialogs = new MutationObserver(update);
  window.addEventListener("scroll", update, true);
  window.addEventListener("resize", update);
  view?.addEventListener("resize", update);
  view?.addEventListener("scroll", update);
  dialogs.observe(document.body, {
    attributeFilter: ["open", "hidden", "class", "style", "data-above", "data-leaf"],
    subtree: true,
    childList: true,
    characterData: true,
  });
  document.addEventListener("visibilitychange", update);
  card.addEventListener("click", action, true);
  intersection.observe(card);
  return stop;
}
